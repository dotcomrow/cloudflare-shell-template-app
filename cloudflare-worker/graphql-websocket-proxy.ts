import {
  BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME,
  BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME,
  browserSubscriptionProofHeaderValue,
} from "../src/app/graphql/browser-subscription-proof";
import {
  BROWSER_SUBSCRIPTION_RECONCILE_OPERATION,
  BROWSER_SUBSCRIPTION_RECONCILE_OPERATION_NAME,
  BROWSER_SUBSCRIPTION_RESOLVE_OPERATION,
  BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
  BROWSER_SUBSCRIPTION_UPSERT_OPERATION,
  BROWSER_SUBSCRIPTION_UPSERT_OPERATION_NAME,
} from "../src/app/graphql/browser-subscription-operations";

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
  createUpgradeResponse(client: WebSocket, headers: Headers): Response;
};

type JsonRecord = Record<string, unknown>;

type BrowserSubscriptionOwnershipProof = {
  subscriptionId: string;
  installationId: string;
  secret: string;
};

const BROWSER_SUBSCRIPTION_OPERATION_DOCUMENTS = new Map<string, string>([
  [BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME, BROWSER_SUBSCRIPTION_RESOLVE_OPERATION.trim()],
  [BROWSER_SUBSCRIPTION_RECONCILE_OPERATION_NAME, BROWSER_SUBSCRIPTION_RECONCILE_OPERATION.trim()],
  [BROWSER_SUBSCRIPTION_UPSERT_OPERATION_NAME, BROWSER_SUBSCRIPTION_UPSERT_OPERATION.trim()],
]);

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

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function browserSubscriptionOwnershipProof(
  encodedValue: string,
): BrowserSubscriptionOwnershipProof | null {
  const encoded = browserSubscriptionProofHeaderValue(encodedValue);
  if (!encoded) {
    return null;
  }
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
    const parsed = asRecord(JSON.parse(new TextDecoder().decode(bytes)));
    const subscriptionId = nonEmpty(parsed?.subscriptionId as string | undefined);
    const installationId = nonEmpty(parsed?.installationId as string | undefined);
    const secret = nonEmpty(parsed?.secret as string | undefined);
    if (
      !subscriptionId
      || subscriptionId.length > 256
      || !installationId
      || installationId.length > 256
      || secret.length < 32
      || secret.length > 512
    ) {
      return null;
    }
    return { subscriptionId, installationId, secret };
  } catch {
    return null;
  }
}

function stripClientProofHeader(payloadValue: unknown): JsonRecord {
  const payload = { ...(asRecord(payloadValue) ?? {}) };
  const headers = { ...(asRecord(payload.headers) ?? {}) };
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME.toLowerCase()) {
      delete headers[name];
    }
  }
  payload.headers = headers;
  return payload;
}

export function graphqlWebSocketClientMessage(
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
  const envelope = asRecord(parsed);
  if (!envelope) {
    return message;
  }

  if (envelope.type === "connection_init") {
    envelope.payload = stripClientProofHeader(envelope.payload);
    return JSON.stringify(envelope);
  }
  if (envelope.type !== "subscribe") {
    return message;
  }

  const payload = asRecord(envelope.payload);
  const operationName = nonEmpty(payload?.operationName as string | undefined);
  const query = nonEmpty(payload?.query as string | undefined);
  const expectedDocument = BROWSER_SUBSCRIPTION_OPERATION_DOCUMENTS.get(operationName);
  if (!payload || !expectedDocument || query !== expectedDocument) {
    return message;
  }

  const variables = { ...(asRecord(payload.variables) ?? {}) };
  const input = { ...(asRecord(variables.input) ?? {}) };
  const body = { ...(asRecord(input.body) ?? {}) };
  delete body.browser_subscription_client_secret;

  const proof = browserSubscriptionOwnershipProof(browserSubscriptionProof);
  const subscriptionId = nonEmpty(body.browser_subscription_id as string | undefined);
  const installationId = nonEmpty(body.browser_installation_id as string | undefined);
  if (
    proof
    && subscriptionId === proof.subscriptionId
    && installationId === proof.installationId
  ) {
    body.browser_subscription_client_secret = proof.secret;
  }
  input.body = body;
  variables.input = input;
  payload.variables = variables;
  envelope.payload = payload;
  return JSON.stringify(envelope);
}

function defaultBridgeRuntime(): WebSocketBridgeRuntime {
  return {
    createPair() {
      const pair = new WebSocketPair();
      return { client: pair[0], server: pair[1] };
    },
    createUpgradeResponse(client, headers) {
      return new Response(null, {
        status: 101,
        statusText: "Switching Protocols",
        headers,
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
  upstreamHeaders: Headers,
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
          ? graphqlWebSocketClientMessage(data, browserSubscriptionProof)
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

  const responseHeaders = new Headers({
    Connection: "Upgrade",
    Upgrade: "websocket",
  });
  const acceptedProtocol = nonEmpty(upstreamHeaders.get("Sec-WebSocket-Protocol"));
  if (acceptedProtocol) {
    responseHeaders.set("Sec-WebSocket-Protocol", acceptedProtocol);
  }

  return runtime.createUpgradeResponse(client, responseHeaders);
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
    return bridgeGraphqlWebSockets(
      upstreamSocket,
      proof,
      upstreamResponse.headers,
      bridgeRuntime,
    );
  } catch (error) {
    console.error("[cloudflare-worker] GraphQL WebSocket service binding failed", {
      spanId,
      error: error instanceof Error ? error.message : "Unknown upstream error",
    });
    return errorResponse(502, "GraphQL WebSocket upstream request failed", spanId);
  }
}
