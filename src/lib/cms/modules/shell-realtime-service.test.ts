import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  createShellRealtimeService,
  parseShellRealtimeCapabilityPolicy,
  shellRealtimeSupported,
} from "./shell-realtime-service";
import { createShellGraphqlTransport } from "./shell-graphql-transport";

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

test("runs an allowlisted GraphQL subscription through the shell-owned WebSocket", async () => {
  FakeWebSocket.instances = [];
  const originalWindow = globalThis.window;
  const originalWebSocket = globalThis.WebSocket;
  Object.assign(globalThis, {
    WebSocket: FakeWebSocket,
    window: {
      WebSocket: FakeWebSocket,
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
    const service = createShellRealtimeService({
      signal: controller.signal,
      policy,
      resolveTargetBaseUrl: () => "https://example.test/graphql",
      resolveRealtimeUrl: () => "wss://example.test/graphql",
      resolveAccessToken: async () => "shell-owned-token",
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
      payload: { headers: { Authorization: "Bearer shell-owned-token" } },
    });

    socket.message({ type: "connection_ack" });
    assert.deepEqual(JSON.parse(socket.sent[1] ?? "{}"), {
      id: result.ok ? result.value.id : "",
      type: "subscribe",
      payload: {
        query: "subscription LiveStatus { status { id state } }",
        operationName: "LiveStatus",
        variables: {},
      },
    });
    socket.message({ type: "next", payload: { data: { status: [{ id: "1", state: "ready" }] } } });
    assert.deepEqual(received, [{ status: [{ id: "1", state: "ready" }] }]);

    socket.message({ type: "ping", payload: { at: 1 } });
    assert.deepEqual(JSON.parse(socket.sent[2] ?? "{}"), { type: "pong", payload: { at: 1 } });
    if (result.ok) await result.value.close("test-complete");
  } finally {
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
  const service = createShellRealtimeService({
    signal: new AbortController().signal,
    policy,
    resolveTargetBaseUrl: () => "https://example.test/graphql",
    resolveRealtimeUrl: () => "wss://example.test/graphql",
    resolveAccessToken: async () => "token",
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

test("durable operation subscriptions do not poll while opening a healthy socket", () => {
  const source = readFileSync("src/lib/cms/modules/shell-operation-service.ts", "utf8");
  const eagerFallbackPattern = /if \(!closed\) \{\s*startPollingFallback\(\);\s*void connectRealtime\(\);\s*\}/g;
  assert.doesNotMatch(source, eagerFallbackPattern);
  assert.equal((source.match(/if \(!closed\) \{\s*void connectRealtime\(\);\s*\}/g) ?? []).length, 2);
  const watchDocumentSource = source.slice(
    source.indexOf("function watchDocument"),
    source.indexOf("function streamDocument"),
  );
  assert.doesNotMatch(watchDocumentSource, /request_payload|response_payload/);
  assert.match(watchDocumentSource, /operation_type: \{_in: \$operationTypes\}/);
});

test("reuses one authenticated GraphQL WebSocket for request-response operations", async () => {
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
    });

    const firstPromise = service.execute({
      target: "platform-graphql",
      transport: "websocket",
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
      transport: "websocket",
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
