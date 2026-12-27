import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { NextRequest } from "next/server";
import type { ServiceBindingFetcher } from "@lib/cms/directus/types";
import {
  BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME,
  BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME,
  browserSubscriptionProofHeaderValue,
} from "./browser-subscription-proof";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED_METHODS = "GET,POST,OPTIONS";
const GRAPHQL_ROUTE_PATH = "/graphql";
const DEFAULT_PROXY_UPSTREAM_URL = "https://graphql.internal/graphql";
const DEFAULT_PROXY_UPSTREAM_PATH = "/graphql";
const BROWSER_ID_COOKIE_NAME = "suncoast_browser_id";
const BROWSER_ID_HEADER_NAME = "X-Suncoast-Browser-Id";
const FORWARDED_HEADERS = [
  "Accept",
  "Accept-Encoding",
  "Authorization",
  "Content-Type",
  "Origin",
  "apollographql-client-name",
  "apollographql-client-version",
  "User-Agent",
  "X-Request-Id",
  "X-Correlation-Id",
  "X-Cloud-Trace-Context",
];
const FORWARDED_WEBSOCKET_HEADERS = [
  "Connection",
  "Upgrade",
  "Sec-WebSocket-Key",
  "Sec-WebSocket-Version",
  "Sec-WebSocket-Protocol",
  "Sec-WebSocket-Extensions",
];

const BEARER_PATTERN = /^Bearer\s+\S+$/i;

type RuntimeEnv = {
  GRAPHQL?: ServiceBindingFetcher;
};

function asNonEmptyString(value: string | null | undefined): string {
  if (!value) {
    return "";
  }
  return value.trim();
}

function getRuntimeEnv(): RuntimeEnv {
  try {
    return getCloudflareContext().env as RuntimeEnv;
  } catch {
    return {};
  }
}

function isWebSocketUpgradeRequest(request: NextRequest): boolean {
  return (request.headers.get("Upgrade") || "").toLowerCase() === "websocket";
}

function hasBearerAuthorization(request: NextRequest): boolean {
  return BEARER_PATTERN.test(asNonEmptyString(request.headers.get("Authorization")));
}

function resolveSpanId(request: NextRequest): string {
  const headerSpanId = asNonEmptyString(request.headers.get("SpanId"));
  if (headerSpanId) {
    return headerSpanId;
  }
  if (typeof crypto?.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizePath(value: string | undefined, fallback: string): string {
  const normalized = asNonEmptyString(value);
  if (!normalized) {
    return fallback;
  }
  if (!normalized.startsWith("/")) {
    return `/${normalized}`;
  }
  return normalized.replace(/\/+$/, "") || "/";
}

function resolveRequestedSuffix(pathname: string): string {
  const normalized = asNonEmptyString(pathname);
  if (!normalized.startsWith(GRAPHQL_ROUTE_PATH)) {
    return normalized;
  }
  const suffix = normalized.slice(GRAPHQL_ROUTE_PATH.length);
  if (!suffix || suffix === "/") {
    return "";
  }
  return suffix;
}

function resolveFallbackTargetUrl(request: NextRequest): string {
  const rawBase =
    asNonEmptyString(process.env.APP_GRAPHQL_PROXY_UPSTREAM_URL) ||
    DEFAULT_PROXY_UPSTREAM_URL;

  let baseUrl: URL;
  try {
    baseUrl = new URL(rawBase);
  } catch {
    baseUrl = new URL(DEFAULT_PROXY_UPSTREAM_URL);
  }

  const configuredPath = normalizePath(baseUrl.pathname, DEFAULT_PROXY_UPSTREAM_PATH);
  const suffix = resolveRequestedSuffix(request.nextUrl.pathname);
  if (suffix === "/healthz" || suffix === "/upstream-probe") {
    const mappedPath = `${suffix}`;
    const target = new URL(baseUrl.origin + mappedPath);
    target.search = request.nextUrl.search;
    return target.toString();
  }

  const cleanBasePath = configuredPath === "/" ? "" : configuredPath;
  const cleanSuffix = asNonEmptyString(suffix)
    ? asNonEmptyString(suffix).replace(/^\/+/, "")
    : "";
  const upstreamPath =
    cleanSuffix.length > 0
      ? `${cleanBasePath}/${cleanSuffix}`
      : `${cleanBasePath || "/"}`;

  const target = new URL(baseUrl.origin + upstreamPath);
  target.search = request.nextUrl.search;
  return target.toString();
}

function copyHeaders(request: NextRequest, isWebSocketUpgrade: boolean): Headers {
  const headers = new Headers();
  const names = isWebSocketUpgrade
    ? [...FORWARDED_HEADERS, ...FORWARDED_WEBSOCKET_HEADERS]
    : FORWARDED_HEADERS;

  for (const headerName of names) {
    const value = request.headers.get(headerName);
    if (value) {
      headers.set(headerName, value);
    }
  }

  if (!isWebSocketUpgrade && !headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (!headers.has("Content-Type") && request.method === "POST") {
    headers.set("Content-Type", "application/json");
  }

  headers.delete("host");

  const browserId = asNonEmptyString(request.cookies.get(BROWSER_ID_COOKIE_NAME)?.value);
  if (browserId && browserId.length <= 256) {
    headers.set(BROWSER_ID_HEADER_NAME, browserId);
  }

  if (isWebSocketUpgrade) {
    const browserSubscriptionProof = browserSubscriptionProofHeaderValue(
      request.cookies.get(BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME)?.value,
    );
    if (browserSubscriptionProof) {
      headers.set(BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME, browserSubscriptionProof);
    }
  }

  const cfConnectingIp = request.headers.get("CF-Connecting-IP");
  if (cfConnectingIp) {
    headers.set("X-Client-IP", cfConnectingIp);
    headers.set("X-Real-IP", cfConnectingIp);
    headers.set("CF-Connecting-IP", cfConnectingIp);
    headers.set("True-Client-IP", cfConnectingIp);
    headers.set("X-Forwarded-For", cfConnectingIp);
    const host = asNonEmptyString(request.headers.get("host"));
    headers.set(
      "Forwarded",
      `for=${cfConnectingIp};proto=${request.nextUrl.protocol};host=${host || "-"}`,
    );
  }

  return headers;
}

function createErrorResponse(
  spanId: string,
  status: number,
  message: string,
  allow?: string,
): Response {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "CDN-Cache-Control": "no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
    "Content-Type": "application/json",
    SpanId: spanId,
  };
  if (allow) {
    headers.Allow = allow;
  }
  return new Response(JSON.stringify({ error: message, spanId }), {
    status,
    headers,
  });
}

async function proxyRequest(request: NextRequest): Promise<Response> {
  const env = getRuntimeEnv();
  const spanId = resolveSpanId(request);
  const isWebSocket = isWebSocketUpgradeRequest(request);
  const method = (request.method || "").toUpperCase();

  if (method !== "GET" && method !== "POST" && method !== "OPTIONS") {
    const response = createErrorResponse(spanId, 405, "Method not allowed", ALLOWED_METHODS);
    return response;
  }

  if (isWebSocket && method !== "GET") {
    const response = createErrorResponse(spanId, 405, "Method not allowed", "GET,OPTIONS");
    return response;
  }

  if (!isWebSocket && method !== "OPTIONS" && !hasBearerAuthorization(request)) {
    const response = createErrorResponse(spanId, 401, "Not authorized");
    response.headers.set("WWW-Authenticate", "Bearer");
    return response;
  }

  const body = method === "POST" ? await request.text() : undefined;
  const targetUrl = resolveFallbackTargetUrl(request);
  const headers = copyHeaders(request, isWebSocket);
  headers.set("SpanId", headers.get("SpanId") || spanId);
  headers.set("X-Proxy-Span-Id", spanId);
  const requestInit: RequestInit = {
    method,
    headers,
    body,
    ...(isWebSocket ? {} : { cache: "no-store" }),
  };
  const binding = env.GRAPHQL;
  let upstreamResponse: Response;
  try {
    upstreamResponse = binding
      ? await binding.fetch(targetUrl, requestInit)
      : await fetch(targetUrl, requestInit);
  } catch {
    return createErrorResponse(spanId, 502, "Upstream request failed");
  }

  // Cloudflare upgrade responses carry a non-standard `webSocket` handle.
  // Reconstructing the Response drops that handle and breaks the upgraded stream.
  if (isWebSocket) {
    return upstreamResponse;
  }

  const responseHeaders = new Headers(upstreamResponse.headers);
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("CDN-Cache-Control", "no-store");
  responseHeaders.set("Cloudflare-CDN-Cache-Control", "no-store");
  responseHeaders.set("SpanId", upstreamResponse.headers.get("SpanId") || spanId);

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  return proxyRequest(request);
}

export async function POST(request: NextRequest): Promise<Response> {
  return proxyRequest(request);
}

export async function OPTIONS(request: NextRequest): Promise<Response> {
  return proxyRequest(request);
}
