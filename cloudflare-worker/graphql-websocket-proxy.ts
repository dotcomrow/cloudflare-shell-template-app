import {
  BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME,
  BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME,
  browserSubscriptionProofHeaderValue,
} from "../src/app/graphql/browser-subscription-proof";

const GRAPHQL_ROUTE_PATH = "/graphql";
const GRAPHQL_SERVICE_URL = "https://graphql.internal/graphql";
const BROWSER_ID_COOKIE_NAME = "suncoast_browser_id";
const BROWSER_ID_HEADER_NAME = "X-Suncoast-Browser-Id";
const FORWARDED_HEADERS = [
  "Accept",
  "Accept-Encoding",
  "Authorization",
  "Connection",
  "Origin",
  "Sec-WebSocket-Extensions",
  "Sec-WebSocket-Key",
  "Sec-WebSocket-Protocol",
  "Sec-WebSocket-Version",
  "Upgrade",
  "User-Agent",
  "X-Cloud-Trace-Context",
  "X-Correlation-Id",
  "X-Request-Id",
] as const;

type ServiceBindingFetcher = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
};

type RuntimeEnv = {
  GRAPHQL?: ServiceBindingFetcher;
};

function nonEmpty(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

function createSpanId(): string {
  if (typeof crypto?.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function cookieValue(cookieHeader: string | null, name: string): string {
  if (!cookieHeader) {
    return "";
  }

  for (const pair of cookieHeader.split(";")) {
    const separator = pair.indexOf("=");
    if (separator < 0 || pair.slice(0, separator).trim() !== name) {
      continue;
    }
    return pair.slice(separator + 1).trim();
  }
  return "";
}

export function isGraphqlWebSocketUpgrade(request: Request): boolean {
  if (request.method.toUpperCase() !== "GET") {
    return false;
  }

  const pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  return pathname === GRAPHQL_ROUTE_PATH
    && nonEmpty(request.headers.get("Upgrade")).toLowerCase() === "websocket";
}

export function graphqlWebSocketHeaders(request: Request, spanId: string): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }

  const cookies = request.headers.get("Cookie");
  const browserId = cookieValue(cookies, BROWSER_ID_COOKIE_NAME);
  if (
    browserId.length > 0
    && browserId.length <= 256
    && /^[\x21-\x7e]+$/.test(browserId)
  ) {
    headers.set(BROWSER_ID_HEADER_NAME, browserId);
  }

  const proof = browserSubscriptionProofHeaderValue(
    cookieValue(cookies, BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME),
  );
  if (proof) {
    headers.set(BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME, proof);
  }

  headers.set("SpanId", spanId);
  headers.set("X-Proxy-Span-Id", spanId);

  const connectingIp = nonEmpty(request.headers.get("CF-Connecting-IP"));
  if (connectingIp) {
    const requestUrl = new URL(request.url);
    headers.set("CF-Connecting-IP", connectingIp);
    headers.set("True-Client-IP", connectingIp);
    headers.set("X-Client-IP", connectingIp);
    headers.set("X-Forwarded-For", connectingIp);
    headers.set("X-Real-IP", connectingIp);
    headers.set(
      "Forwarded",
      `for=${connectingIp};proto=${requestUrl.protocol.replace(":", "")};host=${requestUrl.host}`,
    );
  }

  return headers;
}

function errorResponse(status: number, message: string, spanId: string): Response {
  return new Response(JSON.stringify({ error: message, spanId }), {
    status,
    headers: {
      "Content-Type": "application/json",
      SpanId: spanId,
    },
  });
}

export async function proxyGraphqlWebSocketUpgrade(
  request: Request,
  env: RuntimeEnv,
): Promise<Response | null> {
  if (!isGraphqlWebSocketUpgrade(request)) {
    return null;
  }

  const spanId = createSpanId();
  if (!env.GRAPHQL) {
    return errorResponse(503, "GraphQL service binding is unavailable", spanId);
  }

  const target = new URL(GRAPHQL_SERVICE_URL);
  target.search = new URL(request.url).search;

  try {
    // Return the binding response itself. A Cloudflare 101 response carries a
    // non-standard `webSocket` handle that is lost if the response is rebuilt.
    return await env.GRAPHQL.fetch(target, {
      method: "GET",
      headers: graphqlWebSocketHeaders(request, spanId),
    });
  } catch (error) {
    console.error("[cloudflare-worker] GraphQL WebSocket service binding failed", {
      spanId,
      error: error instanceof Error ? error.message : "Unknown upstream error",
    });
    return errorResponse(502, "GraphQL WebSocket upstream request failed", spanId);
  }
}
