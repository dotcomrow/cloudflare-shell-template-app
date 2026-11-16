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

type UpgradeResponse = Response & {
  webSocket?: WebSocket;
};

type WebSocketBridgeRuntime = {
  createPair(): { client: WebSocket; server: WebSocket };
  createUpgradeResponse(client: WebSocket): Response;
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

export function graphqlWebSocketConnectionInit(
  message: string | ArrayBuffer,
  browserSubscriptionProof: string,
): string | ArrayBuffer {
  if (typeof message !== "string") {
    return message;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(message);
  } catch {
    return message;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return message;
  }

  const envelope = parsed as Record<string, unknown>;
  if (envelope.type !== "connection_init") {
    return message;
  }
  const payload = envelope.payload && typeof envelope.payload === "object" && !Array.isArray(envelope.payload)
    ? { ...(envelope.payload as Record<string, unknown>) }
    : {};
  const headers = payload.headers && typeof payload.headers === "object" && !Array.isArray(payload.headers)
    ? { ...(payload.headers as Record<string, unknown>) }
    : {};
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME.toLowerCase()) {
      delete headers[name];
    }
  }
  if (browserSubscriptionProof) {
    headers[BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME] = browserSubscriptionProof;
  }
  payload.headers = headers;
  envelope.payload = payload;
  return JSON.stringify(envelope);
}

function defaultBridgeRuntime(): WebSocketBridgeRuntime {
  return {
    createPair() {
      const pair = new WebSocketPair();
      return { client: pair[0], server: pair[1] };
    },
    createUpgradeResponse(client) {
      return new Response(null, {
        status: 101,
        webSocket: client,
      } as ResponseInit & { webSocket: WebSocket });
    },
  };
}

function closeSocket(socket: WebSocket, code = 1011, reason = "WebSocket proxy closed"): void {
  try {
    socket.close(code, reason);
  } catch {
    // The peer may already be closed.
  }
}

function bridgeGraphqlWebSockets(
  upstream: WebSocket,
  browserSubscriptionProof: string,
  runtime: WebSocketBridgeRuntime,
): Response {
  const { client, server } = runtime.createPair();
  server.accept();
  upstream.accept();

  server.addEventListener("message", (event) => {
    try {
      const data = event.data;
      upstream.send(
        typeof data === "string" || data instanceof ArrayBuffer
          ? graphqlWebSocketConnectionInit(data, browserSubscriptionProof)
          : data,
      );
    } catch {
      closeSocket(server);
      closeSocket(upstream);
    }
  });
  upstream.addEventListener("message", (event) => {
    try {
      server.send(event.data);
    } catch {
      closeSocket(server);
      closeSocket(upstream);
    }
  });
  server.addEventListener("close", (event) => closeSocket(upstream, event.code, event.reason));
  upstream.addEventListener("close", (event) => closeSocket(server, event.code, event.reason));
  server.addEventListener("error", () => closeSocket(upstream));
  upstream.addEventListener("error", () => closeSocket(server));

  return runtime.createUpgradeResponse(client);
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
  bridgeRuntime: WebSocketBridgeRuntime = defaultBridgeRuntime(),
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
    const upstreamResponse = await env.GRAPHQL.fetch(target, {
      method: "GET",
      headers: graphqlWebSocketHeaders(request, spanId),
    });
    const upstreamSocket = (upstreamResponse as UpgradeResponse).webSocket;
    if (upstreamResponse.status !== 101 || !upstreamSocket) {
      return upstreamResponse;
    }
    const proof = browserSubscriptionProofHeaderValue(
      cookieValue(request.headers.get("Cookie"), BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME),
    );
    return bridgeGraphqlWebSockets(upstreamSocket, proof, bridgeRuntime);
  } catch (error) {
    console.error("[cloudflare-worker] GraphQL WebSocket service binding failed", {
      spanId,
      error: error instanceof Error ? error.message : "Unknown upstream error",
    });
    return errorResponse(502, "GraphQL WebSocket upstream request failed", spanId);
  }
}
