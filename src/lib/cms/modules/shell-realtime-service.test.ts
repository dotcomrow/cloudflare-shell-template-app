import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  createShellRealtimeService,
  parseShellRealtimeCapabilityPolicy,
  shellRealtimeSupported,
} from "./shell-realtime-service";
import { createShellGraphqlTransport, type ShellGraphqlTransport } from "./shell-graphql-transport";
import {
  acquireSharedShellGraphqlTransport,
  getSharedShellGraphqlTransport,
  refreshSharedShellGraphqlConnectionContext,
  registerSharedShellGraphqlTransport,
} from "./shared-shell-graphql-transport";

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readonly protocol: string;
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;

  constructor(url: string, protocol: string) {
    this.url = url;
    this.protocol = protocol;
    FakeWebSocket.instances.push(this);
  }

  send(message: string): void {
    this.sent.push(message);
  }

  close(code = 1000): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code });
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  message(value: unknown): void {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}

async function waitForMessages(socket: FakeWebSocket, type: string, count: number): Promise<Record<string, unknown>[]> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const messages = socket.sent
      .map((message) => JSON.parse(message) as Record<string, unknown>)
      .filter((message) => message.type === type);
    if (messages.length >= count) return messages;
    await Promise.resolve();
  }
  assert.fail(`Expected ${count} ${type} WebSocket messages.`);
}

async function waitForSocketCount(count: number): Promise<FakeWebSocket[]> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (FakeWebSocket.instances.length >= count) return FakeWebSocket.instances;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.fail(`Expected ${count} WebSocket connections.`);
}

function createTestGraphqlTransport(signal: AbortSignal) {
  return createShellGraphqlTransport({
    signal,
    http: {
      async request() {
        throw new Error("GraphQL HTTP must not be used by the shared WebSocket tests.");
      },
    },
    resolveWebSocketUrl: () => "wss://example.test/graphql",
    resolveAccessToken: async () => "shell-owned-token",
    subscribeCredentialChanges: () => () => undefined,
  });
}

test("selects the preferred registered transport and refreshes every active connection context", () => {
  let baseRefreshCount = 0;
  let preferredRefreshCount = 0;
  const base = {
    refreshConnectionContext: () => { baseRefreshCount += 1; },
  } as unknown as ShellGraphqlTransport;
  const preferred = {
    refreshConnectionContext: () => { preferredRefreshCount += 1; },
  } as unknown as ShellGraphqlTransport;
  const baseController = new AbortController();
  const preferredController = new AbortController();
  registerSharedShellGraphqlTransport(base, { signal: baseController.signal });
  registerSharedShellGraphqlTransport(preferred, {
    signal: preferredController.signal,
    priority: 100,
  });

  assert.equal(getSharedShellGraphqlTransport(), preferred);
  refreshSharedShellGraphqlConnectionContext();
  assert.equal(baseRefreshCount, 1);
  assert.equal(preferredRefreshCount, 1);

  preferredController.abort();
  assert.equal(getSharedShellGraphqlTransport(), base);
  baseController.abort();
  assert.equal(getSharedShellGraphqlTransport(), null);
});

test("refreshes a multiply registered shared transport only once", () => {
  let refreshCount = 0;
  const transport = {
    refreshConnectionContext: () => { refreshCount += 1; },
  } as unknown as ShellGraphqlTransport;
  const first = new AbortController();
  const second = new AbortController();
  registerSharedShellGraphqlTransport(transport, { signal: first.signal });
  registerSharedShellGraphqlTransport(transport, { signal: second.signal, priority: 100 });

  refreshSharedShellGraphqlConnectionContext();
  assert.equal(refreshCount, 1);

  first.abort();
  second.abort();
});

test("runs an allowlisted GraphQL subscription through the shell-owned WebSocket", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: {
      WebSocket: FakeWebSocket,
      location: { origin: "https://example.test" },
      openobserveRum: {
        getInternalContext: () => ({ session_id: "55883388-b582-4800-8448-dead08001111" }),
      },
      EventSource: undefined,
      setTimeout,
      clearTimeout,
    },
  });

  try {
    const policy = parseShellRealtimeCapabilityPolicy({
      subscriptions: [{
        target: "platform-graphql",
        transport: "graphql-ws",
        channels: ["LiveStatus"],
        endpointPath: "/graphql",
      }],
    });
    assert.equal(shellRealtimeSupported(policy), true);
    const controller = new AbortController();
    const received: unknown[] = [];
    const graphqlTransport = createTestGraphqlTransport(controller.signal);
    const service = createShellRealtimeService({
      signal: controller.signal,
      policy,
      resolveTargetBaseUrl: () => "https://example.test/graphql",
      graphqlTransport,
    });
    const result = await service.subscribe({
      target: "platform-graphql",
      transport: "graphql-ws",
      channel: "LiveStatus",
      operationName: "LiveStatus",
      document: "subscription LiveStatus { status { id state } }",
      onData: (payload) => received.push(payload),
    });
    assert.equal(result.ok, true);
    await Promise.resolve();

    const socket = FakeWebSocket.instances[0];
    assert.ok(socket);
    assert.equal(socket.url, "wss://example.test/graphql");
    assert.equal(socket.protocol, "graphql-transport-ws");
    socket.open();
    assert.deepEqual(JSON.parse(socket.sent[0] ?? "{}"), {
      type: "connection_init",
      payload: {
        headers: {
          Authorization: "Bearer shell-owned-token",
          baggage: "suncoast.rum_session_id=55883388-b582-4800-8448-dead08001111",
        },
      },
    });

    socket.message({ type: "connection_ack" });
    const [subscriptionRequest] = await waitForMessages(socket, "subscribe", 1);
    assert.equal(typeof subscriptionRequest.id, "string");
    assert.deepEqual(subscriptionRequest.payload, {
      query: "subscription LiveStatus { status { id state } }",
      operationName: "LiveStatus",
      variables: {},
    });
    socket.message({
      type: "next",
      id: subscriptionRequest.id,
      payload: { data: { status: [{ id: "1", state: "ready" }] } },
    });
    assert.deepEqual(received, [{ status: [{ id: "1", state: "ready" }] }]);

    socket.message({ type: "ping", payload: { at: 1 } });
    assert.deepEqual(JSON.parse(socket.sent.at(-1) ?? "{}"), { type: "pong", payload: { at: 1 } });
    if (result.ok) await result.value.close("test-complete");
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("links action receipts and query traces only to the matching RUM session", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  const session = "55883388-b582-4800-8448-dead08001111";
  const traceId = "1234567890abcdef1234567890abcdef";
  const events: Array<{ path: string; body: Record<string, unknown> }> = [];
  const controller = new AbortController();
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: {
      WebSocket: FakeWebSocket,
      location: { origin: "https://example.test" },
      openobserveRum: {
        getInternalContext: () => ({ application_id: "app", session_id: session, view: { id: "view" } }),
        getInitConfiguration: () => ({ service: "internal", env: "preview" }),
      },
      fetch: async (path: string, init: { body: string }) => {
        events.push({ path, body: JSON.parse(init.body) });
        throw new Error("A telemetry failure must not affect the mutation.");
      },
    },
  });
  try {
    const transport = createTestGraphqlTransport(controller.signal);
    const request = {
      target: "platform-graphql",
      document: "mutation Echo($input: json!) { publish_async_request(input: $input) }",
      variables: { input: { privateInput: "exclude from telemetry" } },
      signal: controller.signal,
    } as const;
    const first = transport.execute(request);
    const [socket] = await waitForSocketCount(1);
    socket.open();
    socket.message({ type: "connection_ack" });
    const [firstOperation] = await waitForMessages(socket, "subscribe", 1);
    const receipt = { status: "accepted", trace_id: traceId, rum_session_id: session };
    socket.message({ type: "next", id: firstOperation.id, payload: { data: { publish_async_request: receipt } } });
    assert.equal((await first).ok, true);
    assert.equal(events.length, 1);
    assert.equal(events[0].path, "/api/log/events/v1/rum");
    assert.deepEqual(events[0].body._o2, { trace_id: traceId });
    assert.deepEqual(events[0].body.session, { id: session, type: "user" });
    assert.ok(!JSON.stringify(events[0]).includes("exclude from telemetry"));

    const second = transport.execute(request);
    const [, secondOperation] = await waitForMessages(socket, "subscribe", 2);
    socket.message({ type: "next", id: secondOperation.id, payload: {
      data: { publish_async_request: { ...receipt, rum_session_id: "different-session" } },
    } });
    assert.equal((await second).ok, true);
    assert.equal(events.length, 1);
    const read = transport.execute({ ...request, document: "query Read { items { id } }", variables: {} });
    const [, , readOperation] = await waitForMessages(socket, "subscribe", 3);
    socket.message({ type: "next", id: readOperation.id, payload: {
      data: { items: [{ id: "123" }] },
      extensions: { suncoast_trace: { trace_id: traceId, rum_session_id: session } },
    } });
    assert.equal((await read).ok, true);
    assert.equal(events.length, 2);
    assert.deepEqual(events[1].body._o2, { trace_id: traceId });
  } finally {
    controller.abort();
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("rejects a GraphQL operation that is not the manifest channel", async () => {
  const policy = parseShellRealtimeCapabilityPolicy({
    subscriptions: [{
      target: "platform-graphql",
      transport: "graphql-ws",
      channels: ["AllowedStatus"],
      endpointPath: "/graphql",
    }],
  });
  const controller = new AbortController();
  const service = createShellRealtimeService({
    signal: controller.signal,
    policy,
    resolveTargetBaseUrl: () => "https://example.test/graphql",
    graphqlTransport: createTestGraphqlTransport(controller.signal),
  });
  const result = await service.subscribe({
    target: "platform-graphql",
    transport: "graphql-ws",
    channel: "AllowedStatus",
    operationName: "DifferentStatus",
    document: "subscription DifferentStatus { status { id } }",
    onData: () => undefined,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "INVALID_INPUT");
});

test("all GraphQL owners delegate WebSocket creation to the shared transport", () => {
  const source = readFileSync("src/lib/cms/modules/shell-operation-service.ts", "utf8");
  const realtimeSource = readFileSync("src/lib/cms/modules/shell-realtime-service.ts", "utf8");
  assert.doesNotMatch(source, /new WebSocket/);
  assert.doesNotMatch(realtimeSource, /new WebSocket/);
  assert.equal((source.match(/graphqlTransport\.subscribe/g) ?? []).length, 2);
  assert.equal((realtimeSource.match(/graphqlTransport\.subscribe/g) ?? []).length, 1);
  const watchDocumentSource = source.slice(
    source.indexOf("function watchDocument"),
    source.indexOf("function streamDocument"),
  );
  assert.doesNotMatch(watchDocumentSource, /request_payload|response_payload/);
  assert.match(watchDocumentSource, /operation_type: \{_in: \$operationTypes\}/);
});

test("the shell page owns the shared GraphQL lanes without requiring a CMS module", () => {
  const pageSource = readFileSync("src/app/page.tsx", "utf8");
  const hostSource = readFileSync("src/app/ShellGraphqlTransportHost.tsx", "utf8");
  const notificationsSource = readFileSync("src/app/ShellBrowserNotifications.tsx", "utf8");
  const runtimeSource = readFileSync("src/lib/cms/modules/shell-runtime-v1.ts", "utf8");

  assert.match(pageSource, /<ShellGraphqlTransportHost\s*\/>/);
  assert.ok(
    pageSource.indexOf("<ShellGraphqlTransportHost") < pageSource.indexOf("<CmsModuleHydrator"),
    "the page-level transport host must initialize before optional CMS modules hydrate",
  );
  assert.match(hostSource, /installShellGraphqlTransportHost/);
  assert.match(runtimeSource, /platform-graphql-general\\n\$\{platformEndpoint\}/);
  assert.match(runtimeSource, /platform-graphql-browser-subscriptions\\n\$\{browserSubscriptionWebSocketUrl\(platformEndpoint\)\}/);
  assert.match(runtimeSource, /shell_lane/);
  assert.match(runtimeSource, /browser-subscriptions/);
  assert.match(runtimeSource, /priority:\s*1_000/);
  assert.match(
    notificationsSource,
    /allowWebSocket && getSharedShellGraphqlTransport\(\)/,
  );
  assert.match(
    notificationsSource,
    /sharedWebSocketAvailable = Boolean\(getSharedShellGraphqlTransport\(\)\)/,
  );
  assert.doesNotMatch(
    notificationsSource,
    /authState\.accessToken && getSharedShellGraphqlTransport\(\)/,
  );
});

test("defaults GraphQL request-response operations to one authenticated WebSocket", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    let httpCalls = 0;
    const service = createShellGraphqlTransport({
      signal: controller.signal,
      http: {
        async request() {
          httpCalls += 1;
          throw new Error("HTTP must not be used for a WebSocket request.");
        },
      },
      resolveWebSocketUrl: () => "wss://example.test/graphql",
      resolveAccessToken: async () => "shell-owned-token",
      subscribeCredentialChanges: () => () => undefined,
    });

    const firstPromise = service.execute({
      target: "platform-graphql",
      operationName: "RefreshData",
      document: "query RefreshData { first }",
    });
    await Promise.resolve();
    await Promise.resolve();
    const socket = FakeWebSocket.instances[0];
    assert.ok(socket);
    socket.open();
    socket.message({ type: "connection_ack" });
    const [firstRequest] = await waitForMessages(socket, "subscribe", 1);
    socket.message({ type: "next", id: firstRequest.id, payload: { data: { first: true } } });
    const first = await firstPromise;
    assert.equal(first.ok, true);

    const secondPromise = service.execute({
      target: "platform-graphql",
      operationName: "RefreshData",
      document: "query RefreshData { second }",
    });
    const [, secondRequest] = await waitForMessages(socket, "subscribe", 2);
    socket.message({ type: "next", id: secondRequest.id, payload: { data: { second: true } } });
    const second = await secondPromise;
    assert.equal(second.ok, true);
    assert.equal(FakeWebSocket.instances.length, 1);
    assert.equal(httpCalls, 0);
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("accepts bounded request responses above one MiB and rejects responses above two MiB", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    const transport = createTestGraphqlTransport(controller.signal);
    const acceptedPromise = transport.execute({
      target: "platform-graphql",
      operationName: "LoadLargeResearchResult",
      document: "query LoadLargeResearchResult { research }",
    });
    await Promise.resolve();
    const socket = FakeWebSocket.instances[0];
    assert.ok(socket);
    socket.open();
    socket.message({ type: "connection_ack" });
    const [acceptedRequest] = await waitForMessages(socket, "subscribe", 1);
    socket.message({
      type: "next",
      id: acceptedRequest.id,
      payload: { data: { research: "x".repeat(1_100_000) } },
    });
    assert.equal((await acceptedPromise).ok, true);

    const rejectedPromise = transport.execute({
      target: "platform-graphql",
      operationName: "LoadOversizedResearchResult",
      document: "query LoadOversizedResearchResult { research }",
    });
    const [, rejectedRequest] = await waitForMessages(socket, "subscribe", 2);
    socket.message({
      type: "next",
      id: rejectedRequest.id,
      payload: { data: { research: "x".repeat(2_100_000) } },
    });
    const rejected = await rejectedPromise;
    assert.equal(rejected.ok, false);
    if (!rejected.ok) {
      assert.equal(rejected.error.message, "GraphQL WebSocket payload exceeded the configured limit.");
      assert.equal(rejected.error.retryable, false);
    }
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("pools platform GraphQL consumers onto one WebSocket", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const firstController = new AbortController();
    const secondController = new AbortController();
    let createCount = 0;
    const key = `platform-graphql-test:${Date.now()}`;
    const acquire = (signal: AbortSignal) => acquireSharedShellGraphqlTransport(
      key,
      signal,
      (sharedSignal) => {
        createCount += 1;
        return createTestGraphqlTransport(sharedSignal);
      },
    ).transport;
    const firstTransport = acquire(firstController.signal);
    const secondTransport = acquire(secondController.signal);
    const firstResult = firstTransport.execute({
      target: "platform-graphql",
      operationName: "FirstApplicationList",
      document: "query FirstApplicationList { applications { id } }",
    });
    const secondResult = secondTransport.execute({
      target: "platform-graphql",
      operationName: "SecondApplicationList",
      document: "query SecondApplicationList { applications { id } }",
    });
    await Promise.resolve();

    const socket = FakeWebSocket.instances[0];
    assert.ok(socket);
    socket.open();
    socket.message({ type: "connection_ack" });
    const operations = await waitForMessages(socket, "subscribe", 2);
    for (const operation of operations) {
      socket.message({
        type: "next",
        id: operation.id,
        payload: { data: { applications: [] } },
      });
    }

    assert.equal((await firstResult).ok, true);
    assert.equal((await secondResult).ok, true);
    assert.equal(createCount, 1);
    assert.equal(FakeWebSocket.instances.length, 1);
    firstController.abort();
    secondController.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("keeps one general socket and one browser-subscription socket", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const generalController = new AbortController();
    const browserController = new AbortController();
    const suffix = Date.now();
    const general = acquireSharedShellGraphqlTransport(
      `platform-graphql-general-test:${suffix}`,
      generalController.signal,
      createTestGraphqlTransport,
    ).transport;
    const browser = acquireSharedShellGraphqlTransport(
      `platform-graphql-browser-test:${suffix}`,
      browserController.signal,
      createTestGraphqlTransport,
    ).transport;
    const appList = general.execute({
      target: "platform-graphql",
      operationName: "LoadApplications",
      document: "query LoadApplications { applications { id } }",
    });
    const reconcile = browser.execute({
      target: "platform-graphql",
      operationName: "ReconcileBrowserSubscription",
      document: "mutation ReconcileBrowserSubscription { reconcileBrowserSubscription { ok } }",
    });
    await Promise.resolve();

    assert.equal(FakeWebSocket.instances.length, 2);
    for (const socket of FakeWebSocket.instances) {
      socket.open();
      socket.message({ type: "connection_ack" });
      const [operation] = await waitForMessages(socket, "subscribe", 1);
      const operationName = (operation.payload as Record<string, unknown>).operationName;
      socket.message({
        type: "next",
        id: operation.id,
        payload: operationName === "LoadApplications"
          ? { data: { applications: [] } }
          : { data: { reconcileBrowserSubscription: { ok: true } } },
      });
    }

    assert.equal((await appList).ok, true);
    assert.equal((await reconcile).ok, true);
    assert.equal(FakeWebSocket.instances.length, 2);
    generalController.abort();
    browserController.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("multiplexes queries and subscriptions over the same target connection", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    const transport = createTestGraphqlTransport(controller.signal);
    const received: unknown[] = [];
    const subscription = await transport.subscribe({
      target: "platform-graphql",
      operationName: "LiveStatus",
      document: "subscription LiveStatus { status { id state } }",
      onData: (payload) => received.push(payload),
    });
    assert.equal(subscription.ok, true);
    const queryPromise = transport.execute({
      target: "platform-graphql",
      operationName: "LoadSummary",
      document: "query LoadSummary { summary { count } }",
    });
    await Promise.resolve();

    const socket = FakeWebSocket.instances[0];
    assert.ok(socket);
    socket.open();
    socket.message({ type: "connection_ack" });
    const requests = await waitForMessages(socket, "subscribe", 2);
    const subscriptionRequest = requests.find((message) => {
      const payload = message.payload as Record<string, unknown> | undefined;
      return payload?.operationName === "LiveStatus";
    });
    const queryRequest = requests.find((message) => {
      const payload = message.payload as Record<string, unknown> | undefined;
      return payload?.operationName === "LoadSummary";
    });
    assert.ok(subscriptionRequest);
    assert.ok(queryRequest);
    socket.message({ type: "next", id: subscriptionRequest.id, payload: { data: { status: [{ id: "1", state: "ready" }] } } });
    socket.message({ type: "next", id: queryRequest.id, payload: { data: { summary: { count: 1 } } } });

    const query = await queryPromise;
    assert.equal(query.ok, true);
    assert.deepEqual(received, [{ data: { status: [{ id: "1", state: "ready" }] } }]);
    assert.equal(FakeWebSocket.instances.length, 1);
    if (subscription.ok) await subscription.value.close("test-complete");
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("reconnects shared subscriptions when the authenticated identity changes", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    const credentialEvents: { listener?: () => void } = {};
    const transport = createShellGraphqlTransport({
      signal: controller.signal,
      http: { async request() { throw new Error("HTTP must not be used."); } },
      resolveWebSocketUrl: () => "wss://example.test/graphql",
      resolveAccessToken: async () => "current-shell-token",
      subscribeCredentialChanges(listener) {
        credentialEvents.listener = listener;
        return () => { delete credentialEvents.listener; };
      },
    });
    const subscription = await transport.subscribe({
      target: "platform-graphql",
      operationName: "LiveStatus",
      document: "subscription LiveStatus { status { id state } }",
      reconnect: { maxAttempts: 2, initialBackoffMs: 1, maxBackoffMs: 1 },
      onData: () => undefined,
    });
    assert.equal(subscription.ok, true);
    await Promise.resolve();
    const firstSocket = FakeWebSocket.instances[0];
    assert.ok(firstSocket);
    firstSocket.open();
    firstSocket.message({ type: "connection_ack" });
    await waitForMessages(firstSocket, "subscribe", 1);

    assert.ok(credentialEvents.listener);
    credentialEvents.listener();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const secondSocket = FakeWebSocket.instances[1];
    assert.ok(secondSocket);
    secondSocket.open();
    secondSocket.message({ type: "connection_ack" });
    await waitForMessages(secondSocket, "subscribe", 1);
    assert.equal(FakeWebSocket.instances.length, 2);

    if (subscription.ok) await subscription.value.close("test-complete");
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("refreshes shared WebSocket credentials and retries an upstream 401 once", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    let accessToken = "stale-shell-token";
    let invalidations = 0;
    const transport = createShellGraphqlTransport({
      signal: controller.signal,
      http: { async request() { throw new Error("HTTP must not be used."); } },
      resolveWebSocketUrl: () => "wss://example.test/graphql",
      resolveAccessToken: async () => accessToken,
      invalidateAccessToken() {
        invalidations += 1;
        accessToken = "fresh-shell-token";
      },
      subscribeCredentialChanges: () => () => undefined,
    });

    const request = transport.execute({
      target: "platform-graphql",
      operationName: "LoadApplications",
      document: "query LoadApplications { applications { id } }",
      variables: {},
      timeoutMs: 1_000,
    });
    await Promise.resolve();
    const firstSocket = FakeWebSocket.instances[0];
    assert.ok(firstSocket);
    firstSocket.open();
    firstSocket.message({ type: "connection_ack" });
    const [firstOperation] = await waitForMessages(firstSocket, "subscribe", 1);
    assert.ok(firstOperation);

    firstSocket.message({
      type: "error",
      id: firstOperation.id,
      payload: [{
        message: "Upstream HTTP 401",
        extensions: {
          code: "upstream_http_error",
          upstream: { status: 401, message: "Request is terminated." },
        },
      }],
    });

    const [, secondSocket] = await waitForSocketCount(2);
    assert.ok(secondSocket);
    assert.equal(invalidations, 1);
    secondSocket.open();
    const [connectionInit] = await waitForMessages(secondSocket, "connection_init", 1);
    assert.deepEqual(connectionInit.payload, {
      headers: { Authorization: "Bearer fresh-shell-token" },
    });
    secondSocket.message({ type: "connection_ack" });
    const [retriedOperation] = await waitForMessages(secondSocket, "subscribe", 1);
    assert.equal(retriedOperation.id, firstOperation.id);
    secondSocket.message({
      type: "next",
      id: retriedOperation.id,
      payload: { data: { applications: [{ id: "app-1" }] } },
    });

    const result = await request;
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.value.data, { applications: [{ id: "app-1" }] });
    }
    assert.equal(FakeWebSocket.instances.length, 2);
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("keeps concurrent read operations on one replacement socket during authentication recovery", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    let accessToken = "stale-token";
    const transport = createShellGraphqlTransport({
      signal: controller.signal,
      http: { async request() { throw new Error("HTTP must not be used."); } },
      resolveWebSocketUrl: () => "wss://example.test/graphql",
      resolveAccessToken: async () => accessToken,
      invalidateAccessToken: () => { accessToken = "fresh-token"; },
      subscribeCredentialChanges: () => () => undefined,
    });
    const applications = transport.execute({
      target: "platform-graphql",
      operationName: "LoadApplications",
      document: "query LoadApplications { applications { id } }",
      timeoutMs: 1_000,
    });
    const organizations = transport.execute({
      target: "platform-graphql",
      operationName: "LoadOrganizations",
      document: "query LoadOrganizations { organizations { id } }",
      timeoutMs: 1_000,
    });
    await Promise.resolve();
    const firstSocket = FakeWebSocket.instances[0];
    assert.ok(firstSocket);
    firstSocket.open();
    firstSocket.message({ type: "connection_ack" });
    const firstOperations = await waitForMessages(firstSocket, "subscribe", 2);
    firstSocket.message({
      type: "error",
      id: firstOperations[0]?.id,
      payload: [{
        message: "Upstream HTTP 401",
        extensions: { code: "upstream_http_error", upstream: { status: 401 } },
      }],
    });

    const [, replacementSocket] = await waitForSocketCount(2);
    assert.ok(replacementSocket);
    replacementSocket.open();
    replacementSocket.message({ type: "connection_ack" });
    const retriedOperations = await waitForMessages(replacementSocket, "subscribe", 2);
    assert.deepEqual(
      retriedOperations.map((operation) => (operation.payload as Record<string, unknown>).operationName).sort(),
      ["LoadApplications", "LoadOrganizations"],
    );
    for (const operation of retriedOperations) {
      const operationName = (operation.payload as Record<string, unknown>).operationName;
      replacementSocket.message({
        type: "next",
        id: operation.id,
        payload: operationName === "LoadApplications"
          ? { data: { applications: [] } }
          : { data: { organizations: [] } },
      });
    }

    assert.equal((await applications).ok, true);
    assert.equal((await organizations).ok, true);
    assert.equal(FakeWebSocket.instances.length, 2);
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("stops after one shared WebSocket authentication retry", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    let invalidations = 0;
    const transport = createShellGraphqlTransport({
      signal: controller.signal,
      http: { async request() { throw new Error("HTTP must not be used."); } },
      resolveWebSocketUrl: () => "wss://example.test/graphql",
      resolveAccessToken: async () => invalidations ? "refreshed-token" : "stale-token",
      invalidateAccessToken: () => { invalidations += 1; },
      subscribeCredentialChanges: () => () => undefined,
    });
    const request = transport.execute({
      target: "platform-graphql",
      operationName: "LoadApplications",
      document: "query LoadApplications { applications { id } }",
      variables: {},
      timeoutMs: 1_000,
    });
    const authenticationError = (id: unknown) => ({
      type: "error",
      id,
      payload: [{
        message: "Upstream HTTP 401",
        extensions: { code: "upstream_http_error", upstream: { http_status_code: 401 } },
      }],
    });

    await Promise.resolve();
    const firstSocket = FakeWebSocket.instances[0];
    assert.ok(firstSocket);
    firstSocket.open();
    firstSocket.message({ type: "connection_ack" });
    const [firstOperation] = await waitForMessages(firstSocket, "subscribe", 1);
    firstSocket.message(authenticationError(firstOperation.id));

    const [, secondSocket] = await waitForSocketCount(2);
    assert.ok(secondSocket);
    secondSocket.open();
    secondSocket.message({ type: "connection_ack" });
    const [retriedOperation] = await waitForMessages(secondSocket, "subscribe", 1);
    secondSocket.message(authenticationError(retriedOperation.id));

    const result = await request;
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.retryable, false);
      assert.match(result.error.message, /after refreshing credentials/i);
    }
    assert.equal(invalidations, 1);
    assert.equal(FakeWebSocket.instances.length, 2);
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("replaces a half-open socket when an operation times out", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    const transport = createTestGraphqlTransport(controller.signal);
    const subscription = await transport.subscribe({
      target: "platform-graphql",
      operationName: "LiveStatus",
      document: "subscription LiveStatus { status { id state } }",
      reconnect: { maxAttempts: 2, initialBackoffMs: 1, maxBackoffMs: 1 },
      onData: () => undefined,
    });
    assert.equal(subscription.ok, true);
    const requestPromise = transport.execute({
      target: "platform-graphql",
      operationName: "LoadSummary",
      document: "query LoadSummary { summary { count } }",
      timeoutMs: 5,
    });
    await Promise.resolve();
    const firstSocket = FakeWebSocket.instances[0];
    assert.ok(firstSocket);
    firstSocket.open();
    firstSocket.message({ type: "connection_ack" });
    await waitForMessages(firstSocket, "subscribe", 2);

    const request = await requestPromise;
    assert.equal(request.ok, false);
    if (!request.ok) assert.equal(request.error.code, "TIMEOUT");
    const sockets = await waitForSocketCount(2);
    assert.equal(firstSocket.readyState, FakeWebSocket.CLOSED);
    sockets[1].open();
    sockets[1].message({ type: "connection_ack" });
    await waitForMessages(sockets[1], "subscribe", 1);

    if (subscription.ok) await subscription.value.close("test-complete");
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});

test("replaces a silent socket when its health check is unanswered", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: { WebSocket: FakeWebSocket, setTimeout, clearTimeout },
  });

  try {
    const controller = new AbortController();
    const transport = createShellGraphqlTransport({
      signal: controller.signal,
      http: { async request() { throw new Error("HTTP must not be used."); } },
      resolveWebSocketUrl: () => "wss://example.test/graphql",
      resolveAccessToken: async () => "shell-owned-token",
      subscribeCredentialChanges: () => () => undefined,
      healthCheck: { intervalMs: 2, timeoutMs: 2 },
    });
    const subscription = await transport.subscribe({
      target: "platform-graphql",
      operationName: "LiveStatus",
      document: "subscription LiveStatus { status { id state } }",
      reconnect: { maxAttempts: 2, initialBackoffMs: 1, maxBackoffMs: 1 },
      onData: () => undefined,
    });
    assert.equal(subscription.ok, true);
    await Promise.resolve();
    const firstSocket = FakeWebSocket.instances[0];
    assert.ok(firstSocket);
    firstSocket.open();
    firstSocket.message({ type: "connection_ack" });
    await waitForMessages(firstSocket, "subscribe", 1);

    const sockets = await waitForSocketCount(2);
    assert.equal(firstSocket.readyState, FakeWebSocket.CLOSED);
    assert.ok(sockets[0].sent.some((message) => JSON.parse(message).type === "ping"));

    if (subscription.ok) await subscription.value.close("test-complete");
    controller.abort();
  } finally {
    Object.assign(globalThis, { window: originalWindow, WebSocket: originalWebSocket });
  }
});
