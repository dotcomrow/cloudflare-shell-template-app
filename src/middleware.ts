import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { shouldEnforceShellTrustedTypes } from "./lib/csp/nonce";
import {
  buildCmsContentRouteCandidates,
  normalizeCmsContentSlug,
  resolveCmsContentCacheKey,
  resolveCmsLanguageFromAcceptLanguage,
} from "./lib/cms/directus/cache-key";
import {
  DEFAULT_COLLECTION,
  DEFAULT_RELEASE_CHANNEL,
} from "./lib/cms/directus/constants";
import type { D1Database } from "./lib/cms/directus/types";
import {
  cachedPageRequiresRequestTimeRendering,
  requestHasPrivatePageState,
} from "./lib/cms/page-cache-privacy";
import { AGENT_MARKDOWN_ROUTE, wantsAgentMarkdown } from "./lib/cms/agent-markdown-negotiation";

const DEFAULT_PAGE_CACHE_CONTROL = "public, max-age=0, must-revalidate";
const DEFAULT_STATIC_CACHE_CONTROL = "public, max-age=31536000, immutable";
const DEFAULT_SERVICE_WORKER_CACHE_CONTROL = "public, max-age=0, must-revalidate";
const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate";
const DEFAULT_REFERRER_POLICY = "strict-origin-when-cross-origin";
const DEFAULT_X_CONTENT_TYPE_OPTIONS = "nosniff";
const DEFAULT_HSTS = "max-age=31536000; includeSubDomains; preload";
const NONCE_REQUEST_HEADER = "x-nonce";
const ORIGINAL_REQUEST_URL_HEADER = "x-suncoast-original-request-url";
const ASSET_FILE_PATTERN =
  /\.(?:js|mjs|css|map|txt|xml|json|webmanifest|ico|png|jpg|jpeg|gif|webp|svg|avif|woff|woff2|ttf|otf|wasm)$/i;

type RuntimeEnv = {
  CACHE?: D1Database;
};

type PageCacheHeaders = {
  browserCacheControl: string;
  cdnCacheControl: string;
};

function readHeaderValue(envName: string, fallback: string): string {
  const value = (process.env[envName] ?? "").trim();
  return value.length > 0 ? value : fallback;
}

function readOptionalEnv(envName: string): string | undefined {
  const value = (process.env[envName] ?? "").trim();
  return value.length > 0 ? value : undefined;
}

function readBooleanEnv(envName: string, fallback: boolean): boolean {
  const value = readOptionalEnv(envName);
  if (!value) {
    return fallback;
  }
  const normalized = value.toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function readReleaseChannelEnv(envName: string, fallback: "preview" | "prod"): "preview" | "prod" {
  const value = readOptionalEnv(envName)?.toLowerCase();
  return value === "preview" || value === "prod" ? value : fallback;
}

function sanitizeIdentifier(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) ? value : fallback;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return undefined;
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  const normalized = asOptionalString(value)?.trim().toLowerCase();
  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") {
    return false;
  }
  return false;
}

function normalizeDurationSeconds(value: unknown, fallback: number, maxSeconds: number): number {
  const rawValue = typeof value === "number" ? value : Number.parseInt(asOptionalString(value) ?? "", 10);
  if (!Number.isFinite(rawValue)) {
    return fallback;
  }
  return Math.min(maxSeconds, Math.max(0, Math.floor(rawValue)));
}

function getRuntimeEnv(): RuntimeEnv | undefined {
  try {
    return getCloudflareContext().env as RuntimeEnv;
  } catch {
    return undefined;
  }
}

function isStaticAssetPath(pathname: string): boolean {
  if (pathname.startsWith("/_next/static/")) {
    return true;
  }
  return ASSET_FILE_PATTERN.test(pathname);
}

function isServiceWorkerAssetPath(pathname: string): boolean {
  return pathname === "/sw.js" || /^\/worker-[A-Za-z0-9_.-]+\.js$/.test(pathname);
}

function isDynamicManifestPath(pathname: string): boolean {
  return pathname === "/manifest.json" || pathname === "/api/cms/manifest";
}

function applyCacheHeaders(
  response: NextResponse,
  cacheControl: string,
  {
    cdnCacheControl = cacheControl,
  }: {
    cdnCacheControl?: string;
  } = {},
): void {
  response.headers.set("Cache-Control", cacheControl);
  response.headers.set("CDN-Cache-Control", cdnCacheControl);
  response.headers.set("Cloudflare-CDN-Cache-Control", cdnCacheControl);
}

function appendVaryHeader(response: NextResponse, value: string): void {
  const existing = response.headers.get("Vary");
  if (!existing) {
    response.headers.set("Vary", value);
    return;
  }

  const parts = existing.split(",").map((part) => part.trim().toLowerCase());
  if (!parts.includes(value.toLowerCase())) {
    response.headers.set("Vary", `${existing}, ${value}`);
  }
}

function shouldApplyCsp(pathname: string): boolean {
  if (pathname.startsWith("/api/")) {
    return false;
  }
  if (isStaticAssetPath(pathname)) {
    return false;
  }
  return true;
}

function buildCspHeaderValue(nonce: string, isDev: boolean): string {
  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(isDev ? ["'unsafe-eval'"] : []),
    "https:",
  ].join(" ");
  const styleSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    ...(isDev ? ["'unsafe-inline'"] : []),
    "https:",
  ].join(" ");
  const connectSrc = ["'self'", "https:", "wss:", ...(isDev ? ["http:", "ws:"] : [])].join(" ");

  const csp = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    `style-src ${styleSrc}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https:",
    `connect-src ${connectSrc}`,
    "frame-src 'self' https:",
    "media-src 'self' data: blob: https:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "upgrade-insecure-requests",
  ];

  if (shouldEnforceShellTrustedTypes()) {
    csp.push(
      "require-trusted-types-for 'script'",
      "trusted-types default suncoast-webpack suncoast-module",
    );
  }

  return csp.join("; ");
}

function applySecurityHeaders(
  response: NextResponse,
  request: NextRequest,
  {
    csp,
  }: {
    csp?: string;
  } = {},
): void {
  response.headers.set("Referrer-Policy", DEFAULT_REFERRER_POLICY);
  response.headers.set("X-Content-Type-Options", DEFAULT_X_CONTENT_TYPE_OPTIONS);

  if (request.nextUrl.protocol === "https:") {
    response.headers.set("Strict-Transport-Security", DEFAULT_HSTS);
  }

  if (csp) {
    response.headers.set("Content-Security-Policy", csp);
  }
}

function safeDecodePathname(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

function resolveRequestCmsSlug(request: NextRequest): string | undefined {
  const pathSlug = normalizeCmsContentSlug(safeDecodePathname(request.nextUrl.pathname));
  return pathSlug ?? normalizeCmsContentSlug(process.env.DIRECTUS_CONTENT_SLUG);
}

function resolveRequestCacheKey(request: NextRequest, slug: string): string {
  return resolveCmsContentCacheKey(
    {
      collection: sanitizeIdentifier(process.env.DIRECTUS_CONTENT_COLLECTION, DEFAULT_COLLECTION),
      appId: readOptionalEnv("DIRECTUS_CONTENT_APP_ID"),
      siteKey: readOptionalEnv("DIRECTUS_CONTENT_SITE_KEY"),
      releaseChannel: readReleaseChannelEnv(
        "DIRECTUS_CONTENT_RELEASE_CHANNEL",
        DEFAULT_RELEASE_CHANNEL,
      ),
      languageCode: resolveCmsLanguageFromAcceptLanguage(request.headers.get("Accept-Language")),
      slug,
      useSlugFilter: readBooleanEnv("DIRECTUS_CONTENT_USE_SLUG_FILTER", true),
    },
    readOptionalEnv("DIRECTUS_CACHE_KEY") ?? "",
  );
}

async function readCachedPagePayload(cacheKey: string): Promise<Record<string, unknown> | undefined> {
  const db = getRuntimeEnv()?.CACHE;
  if (!db) {
    return undefined;
  }

  try {
    const row = await db
      .prepare(`
        SELECT payload
        FROM cms_cache
        WHERE cache_key = ?1
        LIMIT 1
      `)
      .bind(cacheKey)
      .first<{ payload: string }>();
    if (!row?.payload) {
      return undefined;
    }
    return asRecord(JSON.parse(row.payload));
  } catch {
    return undefined;
  }
}

function buildCdnCacheControl(maxAgeSeconds: number, staleWhileRevalidateSeconds: number): string {
  if (maxAgeSeconds <= 0) {
    return DEFAULT_PAGE_CACHE_CONTROL;
  }

  const directives = ["public", `s-maxage=${maxAgeSeconds}`];
  if (staleWhileRevalidateSeconds > 0) {
    directives.push(`stale-while-revalidate=${staleWhileRevalidateSeconds}`);
  }
  return directives.join(", ");
}

function resolveCachedPageCacheHeaders(payload: Record<string, unknown>): PageCacheHeaders | undefined {
  if (cachedPageRequiresRequestTimeRendering(payload)) {
    return {
      browserCacheControl: NO_STORE_CACHE_CONTROL,
      cdnCacheControl: NO_STORE_CACHE_CONTROL,
    };
  }
  if (normalizeBoolean(payload.forceLoginForPageAccess)) {
    return undefined;
  }
  if (!normalizeBoolean(payload.pageCacheEnabled)) {
    return undefined;
  }

  const browserMaxAgeSeconds = normalizeDurationSeconds(
    payload.pageCacheBrowserMaxAgeSeconds,
    0,
    86400,
  );
  const cdnMaxAgeSeconds = normalizeDurationSeconds(
    payload.pageCacheCdnMaxAgeSeconds,
    60,
    604800,
  );
  const staleWhileRevalidateSeconds = normalizeDurationSeconds(
    payload.pageCacheStaleWhileRevalidateSeconds,
    300,
    604800,
  );
  const browserCacheControl =
    browserMaxAgeSeconds > 0
      ? `public, max-age=${browserMaxAgeSeconds}`
      : DEFAULT_PAGE_CACHE_CONTROL;
  return {
    browserCacheControl,
    cdnCacheControl: buildCdnCacheControl(cdnMaxAgeSeconds, staleWhileRevalidateSeconds),
  };
}

async function resolvePageCacheHeaders(request: NextRequest): Promise<PageCacheHeaders | undefined> {
  const slug = resolveRequestCmsSlug(request);
  if (!slug) {
    return undefined;
  }

  for (const candidate of buildCmsContentRouteCandidates(slug)) {
    const payload = await readCachedPagePayload(resolveRequestCacheKey(request, candidate));
    if (payload) {
      return resolveCachedPageCacheHeaders(payload);
    }
  }
  return undefined;
}

export async function middleware(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    const passthrough = NextResponse.next();
    applySecurityHeaders(passthrough, request);
    return passthrough;
  }

  const pathname = request.nextUrl.pathname;
  const isDev = process.env.NODE_ENV === "development";
  const shouldApplyPageCsp = shouldApplyCsp(pathname);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(ORIGINAL_REQUEST_URL_HEADER, request.nextUrl.toString());
  const canNegotiateMarkdown = process.env.DIRECTUS_CONTENT_SITE_KEY !== "internal"
    && shouldApplyPageCsp && !pathname.startsWith("/.well-known/") && !pathname.startsWith("/auth/")
    && !request.headers.has("RSC");
  const privatePageState = requestHasPrivatePageState(request.headers, request.cookies);
  if (canNegotiateMarkdown && !privatePageState && wantsAgentMarkdown(request.headers.get("accept"))) {
    const target = request.nextUrl.clone();
    target.pathname = AGENT_MARKDOWN_ROUTE;
    target.search = "";
    const markdown = NextResponse.rewrite(target, { request: { headers: requestHeaders } });
    applySecurityHeaders(markdown, request);
    applyCacheHeaders(markdown, NO_STORE_CACHE_CONTROL);
    appendVaryHeader(markdown, "Accept");
    appendVaryHeader(markdown, "Accept-Language");
    return markdown;
  }

  const nonce = shouldApplyPageCsp ? crypto.randomUUID().replaceAll("-", "") : "";
  const cspHeader = shouldApplyPageCsp ? buildCspHeaderValue(nonce, isDev) : "";

  if (nonce) {
    requestHeaders.set(NONCE_REQUEST_HEADER, nonce);
  } else {
    requestHeaders.delete(NONCE_REQUEST_HEADER);
  }
  if (cspHeader) {
    requestHeaders.set("Content-Security-Policy", cspHeader);
  } else {
    requestHeaders.delete("Content-Security-Policy");
  }

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  applySecurityHeaders(response, request, { csp: cspHeader });

  if (canNegotiateMarkdown) appendVaryHeader(response, "Accept");

  if (privatePageState) {
    applyCacheHeaders(response, NO_STORE_CACHE_CONTROL);
    appendVaryHeader(response, "Authorization");
    return response;
  }

  if (isDynamicManifestPath(pathname)) {
    applyCacheHeaders(response, NO_STORE_CACHE_CONTROL);
    appendVaryHeader(response, "Accept-Language");
    return response;
  }

  if (pathname.startsWith("/api/")) {
    applyCacheHeaders(response, NO_STORE_CACHE_CONTROL);
    return response;
  }

  if (pathname.startsWith("/auth/callback")) {
    applyCacheHeaders(response, NO_STORE_CACHE_CONTROL);
    return response;
  }

  if (isServiceWorkerAssetPath(pathname)) {
    applyCacheHeaders(
      response,
      readHeaderValue("APP_SERVICE_WORKER_CACHE_CONTROL", DEFAULT_SERVICE_WORKER_CACHE_CONTROL),
    );
    return response;
  }

  if (pathname === "/release-metadata.json" || pathname.startsWith("/.well-known/")) {
    applyCacheHeaders(response, NO_STORE_CACHE_CONTROL);
    return response;
  }

  if (isStaticAssetPath(pathname)) {
    applyCacheHeaders(
      response,
      readHeaderValue("APP_STATIC_CACHE_CONTROL", DEFAULT_STATIC_CACHE_CONTROL),
    );
    return response;
  }

  if (canNegotiateMarkdown && pathname === "/") {
    response.headers.append("Link", '</.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/ai-catalog+json"');
    response.headers.append("Link", '</sitemap.xml>; rel="sitemap"; type="application/xml"');
  }

  const pageCacheHeaders = await resolvePageCacheHeaders(request);
  if (pageCacheHeaders) {
    applyCacheHeaders(response, pageCacheHeaders.browserCacheControl, {
      cdnCacheControl: pageCacheHeaders.cdnCacheControl,
    });
  } else {
    applyCacheHeaders(response, readHeaderValue("APP_HTML_CACHE_CONTROL", DEFAULT_PAGE_CACHE_CONTROL));
  }
  appendVaryHeader(response, "Accept-Language");
  return response;
}

export const config = {
  matcher: "/:path*",
};
