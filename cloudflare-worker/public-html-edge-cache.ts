import { wantsAgentMarkdown } from "../src/lib/cms/agent-markdown-negotiation";
import {
  resolveCachedPageMetadata,
  type CachedPageBindings,
} from "../src/lib/cms/cached-page-cache-metadata";
import { resolveCmsLanguageFromAcceptLanguage } from "../src/lib/cms/directus/cache-key";
import { resolveCachedPageCacheHeaders } from "../src/lib/cms/page-cache-policy";
import { PUBLIC_UPDATE_ARTICLE_PATH } from "../src/lib/cms/public-update-path";

type EdgeCacheBindings = CachedPageBindings & {
  APP_PUBLIC_HTML_EDGE_CACHE_HOST?: string;
};

const CMS_DOCUMENT_PATH = /^\/(?:[a-z0-9][a-z0-9_-]{0,127}(?:\/[a-z0-9][a-z0-9_-]{0,127})*)?$/;
const NON_CMS_PATH = /^\/(?:api|auth|flutter|graphql)(?:\/|$)/;
const PRIVATE_OR_SPECIAL_HEADERS = [
  "authorization", "cookie", "proxy-authorization", "cf-access-jwt-assertion",
  "range", "upgrade", "rsc", "next-router-state-tree", "next-router-prefetch",
  "next-router-segment-prefetch",
];
const CACHE_HEADERS = ["Cache-Control", "CDN-Cache-Control", "Cloudflare-CDN-Cache-Control"];
const INCOMPLETE_RENDER_HEADER = "X-Suncoast-Incomplete-Public-Render";
const MAX_HTML_CHECK_BYTES = 1024 * 1024;
const STALE_WHILE_REVALIDATE = /(^|,\s*)stale-while-revalidate=(\d+)(?=\s*(?:,|$))/i;
const MAX_BACKGROUND_REVALIDATION_SECONDS = 604800;

export async function preparePublicHtmlCacheRequest(request: Request, env: EdgeCacheBindings) {
  const url = new URL(request.url);
  if (
    env.DIRECTUS_CONTENT_RELEASE_CHANNEL !== "preview" ||
    env.DIRECTUS_CONTENT_SITE_KEY !== "external" ||
    !env.APP_PUBLIC_HTML_EDGE_CACHE_HOST ||
    url.hostname !== env.APP_PUBLIC_HTML_EDGE_CACHE_HOST ||
    url.protocol !== "https:" || url.port ||
    url.search ||
    request.method !== "GET" ||
    !CMS_DOCUMENT_PATH.test(url.pathname) || NON_CMS_PATH.test(url.pathname) ||
    PRIVATE_OR_SPECIAL_HEADERS.some((name) => request.headers.has(name)) ||
    wantsAgentMarkdown(request.headers.get("Accept"))
  ) return;

  const accept = request.headers.get("Accept");
  if (accept && !/\btext\/html\b|\*\/\*/i.test(accept)) return;

  const language = resolveCmsLanguageFromAcceptLanguage(request.headers.get("Accept-Language"));
  const page = await resolveCachedPageMetadata(url.pathname, language, env, {
    allowRoutePattern: PUBLIC_UPDATE_ARTICLE_PATH.test(url.pathname),
    requireMatchingSlug: true,
  });
  // Require an explicit public CMS page and cache opt-in before consulting the edge.
  // The page revision is part of the key so a CMS edit cannot reuse old HTML.
  if (!page || !(page.forceLoginForPageAccess === false || page.forceLoginForPageAccess === 0) ||
      page.requiredRoleForPageAccess || typeof page.contentHash !== "string" || !page.contentHash ||
      !resolveCachedPageCacheHeaders(page)?.cdnCacheControl.startsWith("public, max-age=")) return;

  return {
    request: new Request(url, { headers: { Accept: "text/html", "Accept-Language": language } }),
    props: { host: url.hostname, language, revision: page.contentHash },
  };
}

function preventCache(response: Response, incomplete = false): Response {
  const headers = new Headers(response.headers);
  for (const name of CACHE_HEADERS) headers.set(name, "no-store");
  headers.delete(INCOMPLETE_RENDER_HEADER);
  if (incomplete) headers.set(INCOMPLETE_RENDER_HEADER, "1");
  return new Response(response.body, {
    status: incomplete ? 503 : response.status,
    statusText: incomplete ? "Service Unavailable" : response.statusText,
    headers,
  });
}

async function hasCompletePublicHtml(response: Response, pathname: string, revision?: string): Promise<boolean> {
  const reader = response.clone().body?.getReader();
  if (!reader) return false;
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_HTML_CHECK_BYTES) return false;
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return false;
  } finally {
    void reader.cancel().catch(() => {});
  }
  // Inspect visible content, not the duplicate data embedded for hydration.
  const main = text.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  if (!main || !text.includes("data-shell-build-version=") || text.includes('data-force-login-for-page-access="true"')) return false;
  if (pathname === "/status") {
    return /Status generated:\s*\d{4}-\d{2}-\d{2}T/i.test(main) &&
      !/current status is temporarily unavailable/i.test(main);
  }
  if (pathname === "/updates") return /href=["']\/updates\/[a-z0-9-]+["']/i.test(main);
  if (PUBLIC_UPDATE_ARTICLE_PATH.test(pathname)) {
    const articleTitle = main.match(/<h1\b[^>]*\bupdate-article-header__title\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
    return Boolean(articleTitle?.replace(/<[^>]*>/g, "").trim());
  }
  const root = text.match(/<div\b[^>]*\bid=["']cms-root["'][^>]*>/i)?.[0];
  const renderedRevision = root?.match(/\bdata-content-hash=["']([^"']+)["']/i)?.[1];
  return Boolean(renderedRevision && renderedRevision === revision && !root?.includes('data-cache-state="miss"'));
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
  if (!await hasCompletePublicHtml(response, new URL(request.url).pathname, revision)) return preventCache(response, true);
  return extendBackgroundRevalidation(response, edgeControl, minimumStaleWhileRevalidateSeconds);
}

export function restorePublicHtmlFallback(response: Response): Response {
  if (response.status !== 503 || response.headers.get(INCOMPLETE_RENDER_HEADER) !== "1") return response;
  const headers = new Headers(response.headers);
  headers.delete(INCOMPLETE_RENDER_HEADER);
  return new Response(response.body, { status: 200, headers });
}
