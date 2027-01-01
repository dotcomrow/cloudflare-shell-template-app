import { wantsAgentMarkdown } from "../src/lib/cms/agent-markdown-negotiation";
import { BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME } from "../src/app/graphql/browser-subscription-proof";
import {
  resolveCachedPageMetadata,
  type CachedPageBindings,
} from "../src/lib/cms/cached-page-cache-metadata";
import { resolveCmsLanguageFromAcceptLanguage } from "../src/lib/cms/directus/cache-key";
import { resolveCachedPageCacheHeaders } from "../src/lib/cms/page-cache-policy";
import { PUBLIC_UPDATE_ARTICLE_PATH } from "../src/lib/cms/public-update-path";
import {
  ENCODED_BROWSER_ENROLLMENT_SLOT,
  SHARED_HTML_ENROLLMENT_HEADER,
} from "../src/lib/cms/public-document-enrollment";

type EdgeCacheBindings = CachedPageBindings & {
  APP_PUBLIC_HTML_EDGE_CACHE_HOST?: string;
};

const CMS_DOCUMENT_PATH = /^\/(?:[a-z0-9][a-z0-9_-]{0,127}(?:\/[a-z0-9][a-z0-9_-]{0,127})*)?$/;
const NON_CMS_PATH = /^\/(?:api|auth|flutter|graphql|mcp)(?:\/|$)/;
const PRIVATE_OR_SPECIAL_HEADERS = [
  "authorization", "proxy-authorization", "cf-access-jwt-assertion",
  "range", "upgrade", "rsc", "next-router-state-tree", "next-router-prefetch",
  "next-router-segment-prefetch",
];
const PUBLIC_DOCUMENT_COOKIES = new Set([
  BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME,
  "suncoast_browser_id",
  // The auth hint is read by the browser to initialize sign-in. Session
  // credentials and unknown cookies still require a private request.
  "suncoast_auth_present",
  "_ga", "_gid", "_gat", "__cf_bm", "_cfuvid", "cf_clearance",
]);
const PUBLIC_ANALYTICS_COOKIE = /^(?:_ga_|_gat_)[a-zA-Z0-9_]+$/;
const UPDATE_CATEGORIES = new Set(["company", "experiments", "insights", "product"]);
const CHANGELOG_TYPES = new Set(["breaking", "feature", "fix", "improvement", "other", "performance", "security"]);

const PRIORITY_PUBLIC_DOCUMENTS = ["/", "/changelog", "/roadmap", "/status", "/updates"];
const MAX_SITEMAP_WARM_PATHS = 1_000;
const CACHE_HEADERS = ["Cache-Control", "CDN-Cache-Control", "Cloudflare-CDN-Cache-Control"];
const INCOMPLETE_RENDER_HEADER = "X-Suncoast-Incomplete-Public-Render";
export const SHARED_RENDER_TIME_HEADER = "X-Suncoast-Shared-Render-Time";
const MAX_PUBLIC_DOCUMENT_BYTES = 1024 * 1024;
const STALE_WHILE_REVALIDATE = /(^|,\s*)stale-while-revalidate=(\d+)(?=\s*(?:,|$))/i;
const MAX_BACKGROUND_REVALIDATION_SECONDS = 604800;

function hasOnlyCacheSafeCookies(header: string | null): boolean {
  return !header || header.split(";").every((part) => {
    const equals = part.indexOf("=");
    if (equals < 1) return false;
    const name = part.slice(0, equals).trim();
    return PUBLIC_DOCUMENT_COOKIES.has(name) || PUBLIC_ANALYTICS_COOKIE.test(name);
  });
}

function allowPublicDocumentQuery(url: URL): boolean {
  if (!url.search) return true;
  const params = url.searchParams;
  if (params.size !== 1) return false;
  if (url.pathname === "/updates") return UPDATE_CATEGORIES.has(params.get("category") ?? "");
  if (url.pathname === "/changelog") {
    return CHANGELOG_TYPES.has(params.get("type") ?? "") || /^[1-9]\d?$/.test(params.get("page") ?? "");
  }
  return false;
}

export async function preparePublicHtmlCacheRequest(
  request: Request,
  env: EdgeCacheBindings,
  seedMissingMetadata?: (language: string) => Promise<void>,
) {
  const url = new URL(request.url);
  if (
    (env.DIRECTUS_CONTENT_RELEASE_CHANNEL !== "preview" && env.DIRECTUS_CONTENT_RELEASE_CHANNEL !== "prod") ||
    env.DIRECTUS_CONTENT_SITE_KEY !== "external" ||
    !env.APP_PUBLIC_HTML_EDGE_CACHE_HOST ||
    url.hostname !== env.APP_PUBLIC_HTML_EDGE_CACHE_HOST ||
    url.protocol !== "https:" || url.port ||
    !allowPublicDocumentQuery(url) ||
    request.method !== "GET" ||
    !CMS_DOCUMENT_PATH.test(url.pathname) || NON_CMS_PATH.test(url.pathname) ||
    PRIVATE_OR_SPECIAL_HEADERS.some((name) => request.headers.has(name)) ||
    !hasOnlyCacheSafeCookies(request.headers.get("Cookie")) ||
    wantsAgentMarkdown(request.headers.get("Accept"))
  ) return;

  const accept = request.headers.get("Accept");
  if (accept && !/\btext\/html\b|\*\/\*/i.test(accept)) return;

  const language = resolveCmsLanguageFromAcceptLanguage(request.headers.get("Accept-Language"));
  const metadataOptions = {
    allowRoutePattern: PUBLIC_UPDATE_ARTICLE_PATH.test(url.pathname),
    requireMatchingSlug: true,
    retryUnavailable: true,
  };
  let page = await resolveCachedPageMetadata(url.pathname, language, env, metadataOptions);
  if (!page && seedMissingMetadata) {
    await seedMissingMetadata(language);
    page = await resolveCachedPageMetadata(url.pathname, language, env, metadataOptions);
    if (!page) throw new Error("Public HTML cache metadata unavailable after seeding");
  }
  // Require an explicit public CMS page and cache opt-in before consulting the edge.
  // The page revision is part of the key so a CMS edit cannot reuse old HTML.
  if (!page || !(page.forceLoginForPageAccess === false || page.forceLoginForPageAccess === 0) ||
      page.requiredRoleForPageAccess || typeof page.contentHash !== "string" || !page.contentHash ||
      !resolveCachedPageCacheHeaders(page)?.cdnCacheControl.startsWith("public, max-age=")) return;

  // One anonymous render per URL, language and revision. Browser ownership
  // proof stays on the live subscription request and never reaches this entrypoint.
  url.search = url.searchParams.toString();
  return {
    request: new Request(url, { headers: { Accept: "text/html", "Accept-Language": language } }),
    props: { host: url.hostname, language, revision: page.contentHash },
  };
}

function preventCache(response: Response, incomplete = false): Response {
  const headers = new Headers(response.headers);
  for (const name of CACHE_HEADERS) headers.set(name, "no-store");
  headers.delete(SHARED_RENDER_TIME_HEADER);
  headers.delete(SHARED_HTML_ENROLLMENT_HEADER);
  headers.delete(INCOMPLETE_RENDER_HEADER);
  if (incomplete) headers.set(INCOMPLETE_RENDER_HEADER, "1");
  return new Response(response.body, {
    status: incomplete ? 503 : response.status,
    statusText: incomplete ? "Service Unavailable" : response.statusText,
    headers,
  });
}

async function readPublicDocument(response: Response): Promise<string | undefined> {
  const reader = response.clone().body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_PUBLIC_DOCUMENT_BYTES) return;
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return;
  } finally {
    void reader.cancel().catch(() => {});
  }
  return text;
}

export async function readPublicDocumentWarmPaths(
  origin: string, fetchSitemap: (request: Request) => Promise<Response>,
): Promise<{ paths: string[]; sitemapComplete: boolean }> {
  const fallback = { paths: PRIORITY_PUBLIC_DOCUMENTS, sitemapComplete: false };
  const sitemapUrl = new URL("/sitemap.xml", origin);
  const response = await fetchSitemap(new Request(sitemapUrl, { headers: {
    accept: "application/xml", host: sitemapUrl.host, "x-forwarded-proto": "https",
  } })).catch(() => undefined);
  try {
    if (!response?.ok || !response.headers.get("content-type")?.startsWith("application/xml")) return fallback;
    const sitemap = await readPublicDocument(response);
    if (!sitemap) return fallback;

    const paths = new Set<string>();
    let sitemapComplete = true;
    // The shell generates this sitemap. Accept canonical, queryless CMS paths only.
    for (const match of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const url = URL.parse(match[1]);
      if (url?.origin !== sitemapUrl.origin || url.username || url.password || url.search || url.hash
        || !CMS_DOCUMENT_PATH.test(url.pathname) || NON_CMS_PATH.test(url.pathname)) continue;
      if (paths.has(url.pathname)) continue;
      if (paths.size === MAX_SITEMAP_WARM_PATHS) {
        sitemapComplete = false;
        break;
      }
      paths.add(url.pathname);
    }
    if (!paths.size) return fallback;
    const priority = PRIORITY_PUBLIC_DOCUMENTS.filter(path => paths.delete(path));
    return { paths: [...priority, ...paths], sitemapComplete };
  } finally {
    void response?.body?.cancel().catch(() => {});
  }
}

function hasCompletePublicHtml(text: string, pathname: string, revision?: string): boolean {
  // Inspect visible content, not the duplicate data embedded for hydration.
  const main = text.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  const root = text.match(/<div\b[^>]*\bid=["']cms-root["'][^>]*>/i)?.[0];
  if (!main || !text.includes("data-shell-build-version=") ||
      text.includes('data-force-login-for-page-access="true"') ||
      root?.includes('data-cms-template-render-failed="true"')) return false;
  if (pathname === "/status") {
    return /Status generated:\s*\d{4}-\d{2}-\d{2}T/i.test(main) &&
      !/current status is temporarily unavailable/i.test(main);
  }
  if (pathname === "/updates") return /href=["']\/updates\/[a-z0-9-]+["']/i.test(main);
  if (PUBLIC_UPDATE_ARTICLE_PATH.test(pathname)) {
    const articleTitle = main.match(/<h1\b[^>]*\bupdate-article-header__title\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
    return Boolean(articleTitle?.replace(/<[^>]*>/g, "").trim());
  }
  const renderedRevision = root?.match(/\bdata-content-hash=["']([^"']+)["']/i)?.[1];
  if (!renderedRevision || renderedRevision !== revision || root?.includes('data-cache-state="miss"')) return false;
  // The feed error renders a CMS shell without releases. Keep serving the last
  // complete document instead of replacing it with that empty response.
  return pathname !== "/changelog" || /<h3\b[^>]*\bchangelog-release__title\b[^>]*>\s*[^<\s]/i.test(main);
}

function extendBackgroundRevalidation(response: Response, policy: string, minimumSeconds: number): Response {
  const staleSeconds = Number(STALE_WHILE_REVALIDATE.exec(policy)?.[2] ?? 0);
  if (!Number.isInteger(minimumSeconds) || minimumSeconds > MAX_BACKGROUND_REVALIDATION_SECONDS ||
      staleSeconds <= 0 || staleSeconds >= minimumSeconds) return response;

  const extended = policy.replace(STALE_WHILE_REVALIDATE, `$1stale-while-revalidate=${minimumSeconds}`);
  const headers = new Headers(response.headers);
  headers.set("Cloudflare-CDN-Cache-Control", extended);
  if (headers.get("CDN-Cache-Control") === policy) headers.set("CDN-Cache-Control", extended);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function guardPublicHtmlResponse(
  response: Response,
  request: Request,
  revision?: string,
  minimumStaleWhileRevalidateSeconds = 0,
  renderStartedAt = Date.now(),
): Promise<Response> {
  const headers = response.headers;
  const edgeControl = headers.get("Cloudflare-CDN-Cache-Control") ?? headers.get("CDN-Cache-Control") ?? "";
  if (
    response.status !== 200 ||
    !(headers.get("Content-Type") ?? "").toLowerCase().startsWith("text/html") ||
    headers.has("Set-Cookie") ||
    /\b(?:private|no-store|no-cache|s-maxage|must-revalidate|proxy-revalidate)\b/i.test(edgeControl) ||
    /\b(?:private|no-store)\b/i.test(headers.get("Cache-Control") ?? "") ||
    !/(?:^|,)\s*public\s*(?:,|$)/i.test(edgeControl) ||
    !/(?:^|,)\s*max-age=[1-9]\d*\s*(?:,|$)/i.test(edgeControl)
  ) return preventCache(response);
  // Surface a refresh failure to Cloudflare so stale-if-error can retain the
  // last complete document. The gateway restores the shell's cold-miss result.
  const html = await readPublicDocument(response);
  if (!html || !hasCompletePublicHtml(html, new URL(request.url).pathname, revision)) return preventCache(response, true);
  const updated = extendBackgroundRevalidation(response, edgeControl, minimumStaleWhileRevalidateSeconds);
  const annotatedHeaders = new Headers(updated.headers);
  annotatedHeaders.set(SHARED_RENDER_TIME_HEADER, String(renderStartedAt));
  annotatedHeaders.set(SHARED_HTML_ENROLLMENT_HEADER, html.includes(ENCODED_BROWSER_ENROLLMENT_SLOT) ? "present" : "absent");
  return new Response(updated.body, { status: updated.status, statusText: updated.statusText, headers: annotatedHeaders });
}

export function hasRecentPublicHtmlRender(response: Response, minimumRenderTime: number): boolean {
  const renderTime = Number(response.headers.get(SHARED_RENDER_TIME_HEADER));
  return response.ok && response.headers.get("CF-Cache-Status") !== "STALE" &&
    Number.isSafeInteger(renderTime) && renderTime > 0 && renderTime >= minimumRenderTime;
}

export function restorePublicHtmlFallback(response: Response): Response {
  if (response.status !== 503 || response.headers.get(INCOMPLETE_RENDER_HEADER) !== "1") return response;
  const headers = new Headers(response.headers);
  headers.delete(INCOMPLETE_RENDER_HEADER);
  return new Response(response.body, { status: 200, headers });
}
