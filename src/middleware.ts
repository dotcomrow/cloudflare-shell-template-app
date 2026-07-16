import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

const DEFAULT_PAGE_CACHE_CONTROL = "public, max-age=0, must-revalidate";
const DEFAULT_STATIC_CACHE_CONTROL = "public, max-age=31536000, immutable";
const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate";
const DEFAULT_REFERRER_POLICY = "strict-origin-when-cross-origin";
const DEFAULT_X_CONTENT_TYPE_OPTIONS = "nosniff";
const DEFAULT_HSTS = "max-age=31536000; includeSubDomains; preload";
const NONCE_REQUEST_HEADER = "x-nonce";
const ASSET_FILE_PATTERN =
  /\.(?:js|mjs|css|map|txt|xml|json|webmanifest|ico|png|jpg|jpeg|gif|webp|svg|avif|woff|woff2|ttf|otf|wasm)$/i;

function readHeaderValue(envName: string, fallback: string): string {
  const value = (process.env[envName] ?? "").trim();
  return value.length > 0 ? value : fallback;
}

function isStaticAssetPath(pathname: string): boolean {
  if (pathname.startsWith("/_next/static/")) {
    return true;
  }
  return ASSET_FILE_PATTERN.test(pathname);
}

function applyCacheHeaders(response: NextResponse, cacheControl: string): void {
  response.headers.set("Cache-Control", cacheControl);
  response.headers.set("CDN-Cache-Control", cacheControl);
  response.headers.set("Cloudflare-CDN-Cache-Control", cacheControl);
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

export function middleware(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    const passthrough = NextResponse.next();
    applySecurityHeaders(passthrough, request);
    return passthrough;
  }

  const pathname = request.nextUrl.pathname;
  const isDev = process.env.NODE_ENV === "development";
  const shouldApplyPageCsp = shouldApplyCsp(pathname);
  const requestHeaders = new Headers(request.headers);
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

  if (pathname.startsWith("/api/")) {
    applyCacheHeaders(response, NO_STORE_CACHE_CONTROL);
    return response;
  }

  if (pathname.startsWith("/auth/callback")) {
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

  applyCacheHeaders(response, readHeaderValue("APP_HTML_CACHE_CONTROL", DEFAULT_PAGE_CACHE_CONTROL));
  appendVaryHeader(response, "Accept-Language");
  return response;
}

export const config = {
  matcher: "/:path*",
};
