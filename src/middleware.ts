import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

const DEFAULT_PAGE_CACHE_CONTROL = "public, max-age=0, must-revalidate";
const DEFAULT_STATIC_CACHE_CONTROL = "public, max-age=31536000, immutable";
const NO_STORE_CACHE_CONTROL = "no-store, no-cache, must-revalidate";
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

export function middleware(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return NextResponse.next();
  }

  const pathname = request.nextUrl.pathname;
  const response = NextResponse.next();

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
  return response;
}

export const config = {
  matcher: "/:path*",
};
