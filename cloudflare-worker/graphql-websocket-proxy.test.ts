import assert from "node:assert/strict";
import test from "node:test";

import {
  graphqlWebSocketClientMessage,
  graphqlWebSocketHeaders,
  isGraphqlWebSocketUpgrade,
  proxyGraphqlWebSocketUpgrade,
} from "./graphql-websocket-proxy";
import {
  BROWSER_SUBSCRIPTION_RECONCILE_OPERATION,
  BROWSER_SUBSCRIPTION_RECONCILE_OPERATION_NAME,
  BROWSER_SUBSCRIPTION_RESOLVE_OPERATION,
  BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
  BROWSER_SUBSCRIPTION_UPSERT_OPERATION,
  BROWSER_SUBSCRIPTION_UPSERT_OPERATION_NAME,
} from "../src/app/graphql/browser-subscription-operations";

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
  assert.equal(headers.get("X-Suncoast-Browser-Subscription-Proof"), null);
  assert.equal(headers.get("Cookie"), null);
  assert.equal(headers.get("SpanId"), "span-1");
});

test("does not forward an invalid cookie proof or a client-supplied proof header", () => {
  const headers = graphqlWebSocketHeaders(websocketRequest({
    cookie: "suncoast_browser_subscription_proof=invalid",
  }), "span-2");

  assert.equal(headers.get("X-Suncoast-Browser-Subscription-Proof"), null);
});

test("removes client-supplied proof from connection_init", () => {
  const proof = ownershipProof();
  const result = graphqlWebSocketClientMessage(JSON.stringify({
    type: "connection_init",
    payload: {
      headers: {
        Authorization: "Bearer token",
        baggage: "suncoast.rum_session_id=55883388-b582-4800-8448-dead08001111",
        "x-suncoast-browser-subscription-proof": "client-spoof",
      },
    },
  }), proof);
  const parsed = JSON.parse(String(result));

  assert.equal(parsed.payload.headers.Authorization, "Bearer token");
  assert.equal(parsed.payload.headers.baggage, "suncoast.rum_session_id=55883388-b582-4800-8448-dead08001111");
  assert.equal(parsed.payload.headers["X-Suncoast-Browser-Subscription-Proof"], undefined);
  assert.equal(parsed.payload.headers["x-suncoast-browser-subscription-proof"], undefined);
});

test("removes a spoofed proof when the browser has no ownership cookie", () => {
  const result = graphqlWebSocketClientMessage(JSON.stringify({
    type: "connection_init",
    payload: { headers: { "X-Suncoast-Browser-Subscription-Proof": "client-spoof" } },
  }), "");
  const parsed = JSON.parse(String(result));

  assert.deepEqual(parsed.payload.headers, {});
});

test("injects the server-held secret into only allowlisted browser-subscription mutations", () => {
  const operations = [
    [BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME, BROWSER_SUBSCRIPTION_RESOLVE_OPERATION],
    [BROWSER_SUBSCRIPTION_RECONCILE_OPERATION_NAME, BROWSER_SUBSCRIPTION_RECONCILE_OPERATION],
    [BROWSER_SUBSCRIPTION_UPSERT_OPERATION_NAME, BROWSER_SUBSCRIPTION_UPSERT_OPERATION],
  ] as const;

  for (const [operationName, query] of operations) {
    const result = graphqlWebSocketClientMessage(JSON.stringify({
      id: `graphql:${operationName}`,
      type: "subscribe",
      payload: {
        operationName,
        query,
        variables: {
          input: {
            body: {
              browser_subscription_id: "subscription-1",
              browser_installation_id: "installation-1",
              browser_subscription_client_secret: "client-spoof",
            },
          },
        },
      },
    }), ownershipProof());
    const parsed = JSON.parse(String(result));

    assert.equal(
      parsed.payload.variables.input.body.browser_subscription_client_secret,
      "a".repeat(64),
    );
  }
});

test("strips a spoofed secret when ownership identifiers do not match", () => {
  const result = graphqlWebSocketClientMessage(JSON.stringify({
    id: "graphql:mismatch",
    type: "subscribe",
    payload: {
      operationName: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
      query: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION,
      variables: {
        input: {
          body: {
            browser_subscription_id: "different-subscription",
            browser_installation_id: "installation-1",
            browser_subscription_client_secret: "client-spoof",
          },
        },
      },
    },
  }), ownershipProof());
  const parsed = JSON.parse(String(result));

  assert.equal(
    parsed.payload.variables.input.body.browser_subscription_client_secret,
    undefined,
  );
});

test("does not inject ownership secret into an unrecognized GraphQL document", () => {
  const message = JSON.stringify({
    id: "graphql:other",
    type: "subscribe",
    payload: {
      operationName: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
      query: "query Other { __typename }",
      variables: { input: { body: {
        browser_subscription_id: "subscription-1",
        browser_installation_id: "installation-1",
      } } },
    },
  });

  assert.equal(graphqlWebSocketClientMessage(message, ownershipProof()), message);
});

test("locks the browser-subscription lane to its service credential and ownership proof", () => {
  const initialized = graphqlWebSocketClientMessage(JSON.stringify({
    type: "connection_init",
    payload: {
      headers: {
        Authorization: "Bearer client-token",
        "X-Hasura-Role": "admin",
      },
    },
  }), ownershipProof(), {
    browserSubscriptionLane: true,
    serviceAccessToken: "service-token",
  });
  assert.deepEqual(JSON.parse(String(initialized)).payload, {
    headers: { Authorization: "Bearer service-token" },
  });

  const allowed = graphqlWebSocketClientMessage(JSON.stringify({
    id: "graphql:resolve",
    type: "subscribe",
    payload: {
      operationName: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
      query: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION,
      variables: { input: { body: {
        browser_subscription_id: "subscription-1",
        browser_installation_id: "installation-1",
      } } },
    },
  }), ownershipProof(), {
    browserSubscriptionLane: true,
    serviceAccessToken: "service-token",
  });
  assert.equal(
    JSON.parse(String(allowed)).payload.variables.input.body.browser_subscription_client_secret,
    "a".repeat(64),
  );

  assert.equal(graphqlWebSocketClientMessage(JSON.stringify({
    id: "graphql:other",
    type: "subscribe",
    payload: {
      operationName: "Other",
      query: "query Other { __typename }",
      variables: {},
    },
  }), ownershipProof(), {
    browserSubscriptionLane: true,
    serviceAccessToken: "service-token",
  }), null);

  assert.equal(graphqlWebSocketClientMessage(JSON.stringify({
    id: "graphql:mismatch",
    type: "subscribe",
    payload: {
      operationName: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
      query: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION,
      variables: { input: { body: {
        browser_subscription_id: "other-subscription",
        browser_installation_id: "installation-1",
      } } },
    },
  }), ownershipProof(), {
    browserSubscriptionLane: true,
    serviceAccessToken: "service-token",
  }), null);
});

test("bridges the service-binding socket and injects proof only into an allowlisted mutation", async () => {
  const upstreamSocket = new FakeWebSocket();
  const clientSocket = new FakeWebSocket();
  const serverSocket = new FakeWebSocket();
  const upstreamResponse = {
    status: 101,
    headers: new Headers({ "Sec-WebSocket-Protocol": "graphql-transport-ws" }),
    webSocket: upstreamSocket,
  } as unknown as Response;
  const clientResponse = { status: 101, webSocket: clientSocket } as unknown as Response;
  let requestedUrl = "";
  let requestedProtocol = "";
  let responseProtocol = "";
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
      createUpgradeResponse: (_client, headers) => {
        responseProtocol = headers.get("Sec-WebSocket-Protocol") ?? "";
        return clientResponse;
      },
    },
  );

  assert.equal(response, clientResponse);
  assert.equal(requestedUrl, "https://graphql.internal/graphql?client=research");
  assert.equal(requestedProtocol, "graphql-transport-ws");
  assert.equal(responseProtocol, "graphql-transport-ws");
  assert.equal(upstreamSocket.accepted, true);
  assert.equal(serverSocket.accepted, true);

  serverSocket.receive(JSON.stringify({
    type: "connection_init",
    payload: { headers: { Authorization: "Bearer token" } },
  }));
  const forwarded = JSON.parse(String(upstreamSocket.sent[0]));
  assert.equal(forwarded.payload.headers.Authorization, "Bearer token");
  assert.equal(forwarded.payload.headers["X-Suncoast-Browser-Subscription-Proof"], undefined);

  serverSocket.receive(JSON.stringify({
    id: "graphql:resolve",
    type: "subscribe",
    payload: {
      operationName: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
      query: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION,
      variables: { input: { body: {
        browser_subscription_id: "subscription-1",
        browser_installation_id: "installation-1",
      } } },
    },
  }));
  const browserAction = JSON.parse(String(upstreamSocket.sent[1]));
  assert.equal(
    browserAction.payload.variables.input.body.browser_subscription_client_secret,
    "a".repeat(64),
  );

  upstreamSocket.receive(JSON.stringify({ type: "connection_ack" }));
  assert.deepEqual(serverSocket.sent, [JSON.stringify({ type: "connection_ack" })]);
});

test("authenticates the anonymous browser-subscription lane with a server token", async () => {
  const originalFetch = globalThis.fetch;
  const upstreamSocket = new FakeWebSocket();
  const clientSocket = new FakeWebSocket();
  const serverSocket = new FakeWebSocket();
  let requestedUrl = "";
  let tokenBody = "";
  globalThis.fetch = async (_input, init) => {
    tokenBody = String(init?.body ?? "");
    return new Response(JSON.stringify({ access_token: "service-token", expires_in: 300 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const response = await proxyGraphqlWebSocketUpgrade(
      websocketRequest({
        cookie: `suncoast_browser_subscription_proof=${ownershipProof()}`,
        path: "/graphql?shell_lane=browser-subscriptions",
      }),
      {
        DIRECTUS_AUTH_AUDIENCE: "graphql-api",
        DIRECTUS_AUTH_SCOPE: "openid",
        DIRECTUS_AUTH_TOKEN_URL: "https://auth.suncoast.systems/token",
        DIRECTUS_CLIENT_ID: "shell-client",
        DIRECTUS_CLIENT_SECRET: "shell-secret",
        GRAPHQL: {
          async fetch(input) {
            requestedUrl = String(input);
            return {
              status: 101,
              headers: new Headers({ "Sec-WebSocket-Protocol": "graphql-transport-ws" }),
              webSocket: upstreamSocket,
            } as unknown as Response;
          },
        },
      },
      {
        createPair: () => ({
          client: clientSocket as unknown as WebSocket,
          server: serverSocket as unknown as WebSocket,
        }),
        createUpgradeResponse: () => ({
          status: 101,
          webSocket: clientSocket,
        } as unknown as Response),
      },
    );

    assert.equal(response?.status, 101);
    assert.equal(requestedUrl, "https://graphql.internal/graphql");
    assert.match(tokenBody, /grant_type=client_credentials/);
    assert.match(tokenBody, /audience=graphql-api/);
    serverSocket.receive(JSON.stringify({
      type: "connection_init",
      payload: { headers: { Authorization: "Bearer browser-token" } },
    }));
    assert.deepEqual(JSON.parse(String(upstreamSocket.sent[0])).payload, {
      headers: { Authorization: "Bearer service-token" },
    });

    serverSocket.receive(JSON.stringify({
      id: "graphql:other",
      type: "subscribe",
      payload: { operationName: "Other", query: "query Other { __typename }" },
    }));
    assert.equal(serverSocket.closed?.code, 4403);
    assert.equal(upstreamSocket.closed?.code, 4403);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects a browser-subscription lane without same-origin ownership", async () => {
  let called = false;
  const response = await proxyGraphqlWebSocketUpgrade(
    websocketRequest({ path: "/graphql?shell_lane=browser-subscriptions" }),
    {
      GRAPHQL: {
        async fetch() {
          called = true;
          return new Response();
        },
      },
    },
  );

  assert.equal(response?.status, 403);
  assert.equal(called, false);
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
