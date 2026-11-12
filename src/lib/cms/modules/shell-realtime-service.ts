"use client";

import { contractFailure, contractSuccess } from "@dotcomrow/shell-contract";
import type {
  ContractResult,
  JsonObject,
  JsonValue,
  RealtimeService,
  RealtimeSubscription,
} from "@dotcomrow/shell-contract";

type RealtimeTransport = "graphql-ws" | "websocket" | "sse";
type RealtimeState = ReturnType<RealtimeSubscription["getState"]>;

type AllowedSubscription = {
  target: string;
  transport: RealtimeTransport;
  channels: string[];
  endpointPath: string;
};

export type ShellRealtimeCapabilityPolicy = {
  subscriptions: AllowedSubscription[];
  maxSubscriptions: number;
  maxPayloadBytes: number;
  reconnect: {
    maxAttempts: number;
    initialBackoffMs: number;
    maxBackoffMs: number;
  };
};

type CreateShellRealtimeServiceInput = {
  signal: AbortSignal;
  policy: ShellRealtimeCapabilityPolicy;
  resolveTargetBaseUrl(target: string): string;
  resolveRealtimeUrl(target: string): string;
  resolveAccessToken(target: string, signal: AbortSignal): Promise<string>;
};

const DEFAULT_ENDPOINT_PATH = "/api/realtime/events";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(asString(value), 10);
  return Number.isFinite(parsed)
    ? Math.min(maximum, Math.max(minimum, Math.floor(parsed)))
    : fallback;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map(asString).filter(Boolean)));
}

export function parseShellRealtimeCapabilityPolicy(value: JsonObject | undefined): ShellRealtimeCapabilityPolicy {
  const source = asRecord(value);
  const reconnect = asRecord(source.reconnect);
  const subscriptions = Array.isArray(source.subscriptions)
    ? source.subscriptions.flatMap((raw): AllowedSubscription[] => {
        const entry = asRecord(raw);
        const target = asString(entry.target);
        const transport = asString(entry.transport) as RealtimeTransport;
        const channels = strings(entry.channels);
        if (!target || !["graphql-ws", "websocket", "sse"].includes(transport) || channels.length === 0) return [];
        const configuredPath = asString(entry.endpointPath);
        if (transport === "sse" && (target !== "shell" || (configuredPath && configuredPath !== DEFAULT_ENDPOINT_PATH))) {
          return [];
        }
        const endpointPath = transport === "sse"
          ? DEFAULT_ENDPOINT_PATH
          : configuredPath.startsWith("/") ? configuredPath : DEFAULT_ENDPOINT_PATH;
        return [{ target, transport, channels, endpointPath }];
      })
    : [];
  return {
    subscriptions,
    maxSubscriptions: boundedInteger(source.maxSubscriptions, 4, 1, 32),
    maxPayloadBytes: boundedInteger(source.maxPayloadBytes, 64 * 1024, 1024, 1024 * 1024),
    reconnect: {
      maxAttempts: boundedInteger(reconnect.maxAttempts, 8, 0, 100),
      initialBackoffMs: boundedInteger(reconnect.initialBackoffMs, 500, 100, 60_000),
      maxBackoffMs: boundedInteger(reconnect.maxBackoffMs, 10_000, 100, 300_000),
    },
  };
}

export function shellRealtimeSupported(policy: ShellRealtimeCapabilityPolicy): boolean {
  if (typeof window === "undefined") return false;
  return policy.subscriptions.some((entry) => (
    entry.transport === "sse"
      ? typeof window.EventSource === "function"
      : typeof window.WebSocket === "function"
  ));
}

function subscriptionId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `realtime-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function safeCallback(callback: (() => void) | undefined): void {
  try {
    callback?.();
  } catch {
    // A module callback must not break shell-owned connection lifecycle handling.
  }
}

export function createShellRealtimeService(input: CreateShellRealtimeServiceInput): RealtimeService {
  const active = new Set<string>();
  input.signal.addEventListener("abort", () => active.clear(), { once: true });

  return {
    async subscribe<TPayload extends JsonValue = JsonValue>(request: {
      target: string;
      transport: RealtimeTransport;
      document?: string;
      operationName?: string;
      variables?: JsonObject;
      channel?: string;
      onData: (payload: TPayload) => void;
      onError?: (error: { code: string; message: string; retryable: boolean }) => void;
      onStateChange?: (state: RealtimeState) => void;
      options?: { signal?: AbortSignal; timeoutMs?: number; correlationId?: string };
    }): Promise<ContractResult<RealtimeSubscription<TPayload>>> {
      const channel = asString(request.channel);
      const allowed = input.policy.subscriptions.find((entry) => (
        entry.target === request.target
        && entry.transport === request.transport
        && entry.channels.includes(channel)
      ));
      if (!allowed) {
        return contractFailure({
          code: "AUTHORIZATION_DENIED",
          message: `Realtime subscription ${request.transport}:${request.target}:${channel || "(missing channel)"} is not declared by the module manifest.`,
          retryable: false,
          ...(request.options?.correlationId ? { correlationId: request.options.correlationId } : {}),
        });
      }
      if (request.transport === "websocket") {
        return contractFailure({
          code: "CAPABILITY_UNAVAILABLE",
          message: "Raw WebSocket subscriptions are not enabled; use an authorized graphql-ws operation or SSE channel.",
          retryable: false,
        });
      }
      if (request.transport === "graphql-ws" && (
        !asString(request.document)
        || !asString(request.operationName)
        || asString(request.operationName) !== channel
      )) {
        return contractFailure({
          code: "INVALID_INPUT",
          message: "A graphql-ws subscription requires a document and a manifest-allowlisted operationName/channel pair.",
          retryable: false,
        });
      }
      const browserTransportAvailable = request.transport === "sse"
        ? typeof window.EventSource === "function"
        : typeof window.WebSocket === "function";
      if (!browserTransportAvailable) {
        return contractFailure({
          code: "CAPABILITY_UNAVAILABLE",
          message: `${request.transport} is unavailable in this browser.`,
          retryable: false,
        });
      }
      if (active.size >= input.policy.maxSubscriptions) {
        return contractFailure({
          code: "QUOTA_EXCEEDED",
          message: `The module has reached its limit of ${input.policy.maxSubscriptions} realtime subscriptions.`,
          retryable: false,
        });
      }
      const endpointUrl = request.transport === "sse"
        ? input.resolveTargetBaseUrl(request.target)
        : input.resolveRealtimeUrl(request.target);
      if (!endpointUrl) {
        return contractFailure({
          code: "NOT_FOUND",
          message: `Unknown or unconfigured realtime target: ${request.target}`,
          retryable: false,
        });
      }

      const id = subscriptionId();
      let state: RealtimeState = "connecting";
      let source: EventSource | null = null;
      let socket: WebSocket | null = null;
      let reconnectTimer: number | null = null;
      let connectTimer: number | null = null;
      let reconnectAttempts = 0;
      let closed = false;
      let connectionGeneration = 0;

      const notifyState = (next: RealtimeState) => {
        if (state === next) return;
        state = next;
        safeCallback(request.onStateChange ? () => request.onStateChange?.(next) : undefined);
      };
      const notifyError = (message: string, retryable: boolean) => {
        safeCallback(request.onError ? () => request.onError?.({
          code: retryable ? "NETWORK_UNAVAILABLE" : "SERVICE_UNAVAILABLE",
          message,
          retryable,
        }) : undefined);
      };
      const clearTimers = () => {
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        if (connectTimer !== null) window.clearTimeout(connectTimer);
        reconnectTimer = null;
        connectTimer = null;
      };
      const close = () => {
        if (closed) return;
        closed = true;
        clearTimers();
        source?.close();
        source = null;
        if (socket?.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify({ id, type: "complete" }));
          } catch {
            // Closing the socket below is sufficient if it changed state.
          }
        }
        socket?.close(1000, "Realtime subscription closed");
        socket = null;
        connectionGeneration += 1;
        active.delete(id);
        notifyState("closed");
        input.signal.removeEventListener("abort", close);
        request.options?.signal?.removeEventListener("abort", close);
      };

      const connectSse = () => {
        if (closed) return;
        const url = new URL(allowed.endpointPath, endpointUrl.endsWith("/") ? endpointUrl : `${endpointUrl}/`);
        url.searchParams.set("channel", channel);
        url.searchParams.set("subscription", id);
        try {
          source = new EventSource(url.toString());
        } catch (error) {
          active.delete(id);
          notifyState("failed");
          notifyError(error instanceof Error ? error.message : "Unable to create the realtime connection.", false);
          return;
        }
        const timeoutMs = boundedInteger(request.options?.timeoutMs, 15_000, 100, 300_000);
        connectTimer = window.setTimeout(() => {
          source?.close();
          source = null;
          notifyError("Realtime connection timed out before opening.", true);
          scheduleReconnect();
        }, timeoutMs);
        source.onopen = () => {
          if (connectTimer !== null) window.clearTimeout(connectTimer);
          connectTimer = null;
          reconnectAttempts = 0;
          notifyState("open");
        };
        source.onmessage = (event) => {
          if (new TextEncoder().encode(event.data).byteLength > input.policy.maxPayloadBytes) {
            notifyError("Realtime payload exceeded the manifest policy limit.", false);
            return;
          }
          let payload: JsonValue = event.data;
          try {
            payload = JSON.parse(event.data) as JsonValue;
          } catch {
            // Text is a valid contract JSON value.
          }
          safeCallback(() => request.onData(payload as TPayload));
        };
        source.onerror = () => {
          source?.close();
          source = null;
          if (connectTimer !== null) window.clearTimeout(connectTimer);
          connectTimer = null;
          notifyError("Realtime connection was interrupted.", true);
          scheduleReconnect();
        };
      };

      const connectGraphqlWs = async () => {
        if (closed) return;
        const generation = ++connectionGeneration;
        try {
          const accessToken = await input.resolveAccessToken(request.target, request.options?.signal ?? input.signal);
          if (closed || generation !== connectionGeneration) return;
          const nextSocket = new WebSocket(endpointUrl, "graphql-transport-ws");
          socket = nextSocket;
          const timeoutMs = boundedInteger(request.options?.timeoutMs, 15_000, 100, 300_000);
          connectTimer = window.setTimeout(() => {
            if (socket === nextSocket) nextSocket.close(4408, "Connection acknowledgement timeout");
          }, timeoutMs);
          nextSocket.onopen = () => {
            nextSocket.send(JSON.stringify({
              type: "connection_init",
              payload: { headers: { Authorization: `Bearer ${accessToken}` } },
            }));
          };
          nextSocket.onmessage = (event) => {
            if (closed || socket !== nextSocket || typeof event.data !== "string") return;
            if (new TextEncoder().encode(event.data).byteLength > input.policy.maxPayloadBytes) {
              notifyError("Realtime payload exceeded the manifest policy limit.", false);
              return;
            }
            let message: Record<string, unknown>;
            try {
              message = asRecord(JSON.parse(event.data));
            } catch {
              notifyError("The GraphQL WebSocket returned invalid JSON.", false);
              return;
            }
            const messageType = asString(message.type);
            if (messageType === "ping") {
              nextSocket.send(JSON.stringify({ type: "pong", ...(message.payload === undefined ? {} : { payload: message.payload }) }));
              return;
            }
            if (messageType === "connection_ack") {
              if (connectTimer !== null) window.clearTimeout(connectTimer);
              connectTimer = null;
              reconnectAttempts = 0;
              notifyState("open");
              nextSocket.send(JSON.stringify({
                id,
                type: "subscribe",
                payload: {
                  query: request.document,
                  operationName: request.operationName,
                  variables: request.variables ?? {},
                },
              }));
              return;
            }
            if (messageType === "next") {
              const payload = asRecord(message.payload);
              const data = payload.data;
              safeCallback(() => request.onData((data ?? payload) as TPayload));
              return;
            }
            if (messageType === "error") {
              notifyError("The GraphQL subscription returned an error.", false);
              nextSocket.close(4400, "GraphQL subscription error");
              return;
            }
            if (messageType === "complete") close();
          };
          nextSocket.onerror = () => {
            if (closed || socket !== nextSocket) return;
            notifyError("GraphQL WebSocket connection failed.", true);
          };
          nextSocket.onclose = (event) => {
            if (socket === nextSocket) socket = null;
            if (connectTimer !== null) window.clearTimeout(connectTimer);
            connectTimer = null;
            if (closed || generation !== connectionGeneration) return;
            if (event.code === 4401 || event.code === 4403) {
              active.delete(id);
              notifyState("failed");
              notifyError("GraphQL WebSocket authentication or authorization failed.", false);
              return;
            }
            notifyError("GraphQL WebSocket connection was interrupted.", true);
            scheduleReconnect();
          };
        } catch (error) {
          if (closed || generation !== connectionGeneration) return;
          notifyError(error instanceof Error ? error.message : "Unable to authorize the GraphQL WebSocket.", true);
          scheduleReconnect();
        }
      };

      const connect = () => {
        if (request.transport === "sse") connectSse();
        else void connectGraphqlWs();
      };

      const scheduleReconnect = () => {
        if (closed || reconnectTimer !== null) return;
        if (reconnectAttempts >= input.policy.reconnect.maxAttempts) {
          active.delete(id);
          notifyState("failed");
          notifyError("Realtime reconnect attempts were exhausted.", false);
          return;
        }
        reconnectAttempts += 1;
        notifyState("reconnecting");
        const delay = Math.min(
          input.policy.reconnect.maxBackoffMs,
          input.policy.reconnect.initialBackoffMs * 2 ** (reconnectAttempts - 1),
        );
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, delay);
      };

      const subscription: RealtimeSubscription<TPayload> = {
        id,
        close,
        getState: () => state,
      };
      active.add(id);
      safeCallback(request.onStateChange ? () => request.onStateChange?.("connecting") : undefined);
      input.signal.addEventListener("abort", close, { once: true });
      if (request.options?.signal) {
        if (request.options.signal.aborted) close();
        else request.options.signal.addEventListener("abort", close, { once: true });
      }
      if (!closed) connect();
      return contractSuccess(subscription, request.options?.correlationId);
    },
  };
}
