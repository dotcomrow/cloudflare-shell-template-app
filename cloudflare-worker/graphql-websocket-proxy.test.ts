import assert from "node:assert/strict";
import test from "node:test";

import {
  graphqlWebSocketConnectionInit,
  graphqlWebSocketHeaders,
  isGraphqlWebSocketUpgrade,
  proxyGraphqlWebSocketUpgrade,
} from "./graphql-websocket-proxy";

class FakeWebSocket extends EventTarget {
  accepted = false;
  closed: { code?: number; reason?: string } | null = null;
  sent: unknown[] = [];

  accept(): void {
    this.accepted = true;
  }

  send(data: unknown): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }

  receive(data: unknown): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

function ownershipProof(): string {
  return Buffer.from(JSON.stringify({
    subscriptionId: "subscription-1",
    installationId: "installation-1",
    secret: "a".repeat(64),
  }), "utf8").toString("base64url");
}

function websocketRequest(options: { cookie?: string; path?: string } = {}): Request {
  return new Request(`https://research.suncoast.systems${options.path ?? "/graphql"}`, {
    method: "GET",
    headers: {
      Connection: "Upgrade",
      Cookie: options.cookie ?? "",
      Origin: "https://research.suncoast.systems",
      "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      "Sec-WebSocket-Protocol": "graphql-transport-ws",
      "Sec-WebSocket-Version": "13",
      Upgrade: "websocket",
      "X-Suncoast-Browser-Subscription-Proof": "client-supplied-proof-must-not-pass",
    },
  });
}

test("matches only GraphQL GET WebSocket upgrades", () => {
  assert.equal(isGraphqlWebSocketUpgrade(websocketRequest()), true);
  assert.equal(isGraphqlWebSocketUpgrade(websocketRequest({ path: "/graphql/" })), true);
  assert.equal(isGraphqlWebSocketUpgrade(websocketRequest({ path: "/api/graphql" })), false);
  assert.equal(isGraphqlWebSocketUpgrade(new Request("https://research.suncoast.systems/graphql")), false);
});

test("creates an allowlisted upgrade request with server-held browser identity", () => {
  const proof = ownershipProof();
  const headers = graphqlWebSocketHeaders(websocketRequest({
    cookie: `session=private; suncoast_browser_id=browser-1; suncoast_browser_subscription_proof=${proof}`,
  }), "span-1");

  assert.equal(headers.get("Upgrade"), "websocket");
  assert.equal(headers.get("Sec-WebSocket-Protocol"), "graphql-transport-ws");
  assert.equal(headers.get("X-Suncoast-Browser-Id"), "browser-1");
  assert.equal(headers.get("X-Suncoast-Browser-Subscription-Proof"), proof);
  assert.equal(headers.get("Cookie"), null);
  assert.equal(headers.get("SpanId"), "span-1");
});

test("does not forward an invalid cookie proof or a client-supplied proof header", () => {
  const headers = graphqlWebSocketHeaders(websocketRequest({
    cookie: "suncoast_browser_subscription_proof=invalid",
  }), "span-2");

  assert.equal(headers.get("X-Suncoast-Browser-Subscription-Proof"), null);
});

test("injects the server-held proof into connection_init", () => {
  const proof = ownershipProof();
  const result = graphqlWebSocketConnectionInit(JSON.stringify({
    type: "connection_init",
    payload: {
      headers: {
        Authorization: "Bearer token",
        "x-suncoast-browser-subscription-proof": "client-spoof",
      },
    },
  }), proof);
  const parsed = JSON.parse(String(result));

  assert.equal(parsed.payload.headers.Authorization, "Bearer token");
  assert.equal(parsed.payload.headers["X-Suncoast-Browser-Subscription-Proof"], proof);
  assert.equal(parsed.payload.headers["x-suncoast-browser-subscription-proof"], undefined);
});

test("removes a spoofed proof when the browser has no ownership cookie", () => {
  const result = graphqlWebSocketConnectionInit(JSON.stringify({
    type: "connection_init",
    payload: { headers: { "X-Suncoast-Browser-Subscription-Proof": "client-spoof" } },
  }), "");
  const parsed = JSON.parse(String(result));

  assert.deepEqual(parsed.payload.headers, {});
});

test("bridges the service-binding socket, preserves the query, and injects proof", async () => {
  const upstreamSocket = new FakeWebSocket();
  const clientSocket = new FakeWebSocket();
  const serverSocket = new FakeWebSocket();
  const upstreamResponse = { status: 101, webSocket: upstreamSocket } as unknown as Response;
  const clientResponse = { status: 101, webSocket: clientSocket } as unknown as Response;
  let requestedUrl = "";
  let requestedProtocol = "";
  const request = websocketRequest({
    cookie: `suncoast_browser_subscription_proof=${ownershipProof()}`,
    path: "/graphql?client=research",
  });

  const response = await proxyGraphqlWebSocketUpgrade(
    request,
    {
      GRAPHQL: {
        async fetch(input, init) {
          requestedUrl = String(input);
          requestedProtocol = new Headers(init?.headers).get("Sec-WebSocket-Protocol") ?? "";
          return upstreamResponse;
        },
      },
    },
    {
      createPair: () => ({
        client: clientSocket as unknown as WebSocket,
        server: serverSocket as unknown as WebSocket,
      }),
      createUpgradeResponse: () => clientResponse,
    },
  );

  assert.equal(response, clientResponse);
  assert.equal(requestedUrl, "https://graphql.internal/graphql?client=research");
  assert.equal(requestedProtocol, "graphql-transport-ws");
  assert.equal(upstreamSocket.accepted, true);
  assert.equal(serverSocket.accepted, true);

  serverSocket.receive(JSON.stringify({
    type: "connection_init",
    payload: { headers: { Authorization: "Bearer token" } },
  }));
  const forwarded = JSON.parse(String(upstreamSocket.sent[0]));
  assert.equal(forwarded.payload.headers.Authorization, "Bearer token");
  assert.equal(
    forwarded.payload.headers["X-Suncoast-Browser-Subscription-Proof"],
    ownershipProof(),
  );

  upstreamSocket.receive(JSON.stringify({ type: "connection_ack" }));
  assert.deepEqual(serverSocket.sent, [JSON.stringify({ type: "connection_ack" })]);
});

test("leaves ordinary requests for OpenNext", async () => {
  let called = false;
  const response = await proxyGraphqlWebSocketUpgrade(
    new Request("https://research.suncoast.systems/graphql"),
    {
      GRAPHQL: {
        async fetch() {
          called = true;
          return new Response();
        },
      },
    },
  );

  assert.equal(response, null);
  assert.equal(called, false);
});
