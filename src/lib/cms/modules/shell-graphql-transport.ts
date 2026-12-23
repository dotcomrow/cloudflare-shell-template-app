"use client";

import { contractFailure, contractSuccess } from "@dotcomrow/shell-contract";
import type {
  ContractResult,
  GraphqlRequest,
  GraphqlResponse,
  GraphqlService,
  HttpService,
  JsonObject,
  JsonValue,
  RealtimeSubscription,
} from "@dotcomrow/shell-contract";

import { graphqlRumBaggage, recordGraphqlRumTrace } from "../../telemetry/rum-session";

type CreateShellGraphqlTransportInput = {
  signal: AbortSignal;
  http: HttpService;
  resolveWebSocketUrl(target: string): string;
  resolveAccessToken(target: string, signal: AbortSignal): Promise<string>;
  invalidateAccessToken?(target: string): void;
  subscribeCredentialChanges(listener: () => void): () => void;
  healthCheck?: { intervalMs: number; timeoutMs: number };
  reportEvent?(name: string, attributes: JsonObject): void;
};

type SocketState = ReturnType<RealtimeSubscription["getState"]>;
type ReconnectPolicy = { maxAttempts: number; initialBackoffMs: number; maxBackoffMs: number };

export type ShellGraphqlSubscriptionRequest<TPayload extends JsonValue = JsonValue> = {
  target: string;
  document: string;
  operationName?: string;
  variables?: JsonObject;
  signal?: AbortSignal;
  maxPayloadBytes?: number;
  reconnect?: ReconnectPolicy;
  onData(payload: TPayload): void;
  onError?(error: { message: string; retryable: boolean; details?: JsonValue }): void;
  onStateChange?(state: SocketState): void;
};

export interface ShellGraphqlTransport extends GraphqlService {
  subscribe<TPayload extends JsonValue = JsonValue>(
    request: ShellGraphqlSubscriptionRequest<TPayload>,
  ): Promise<ContractResult<RealtimeSubscription<TPayload>>>;
  /** Reconnects active sockets so server-side handshake context such as HttpOnly cookies is refreshed. */
  refreshConnectionContext(): void;
}

type TransportOperation = {
  id: string;
  document: string;
  operationName?: string;
  variables: JsonObject;
  persistent: boolean;
  retryOnReconnect: boolean;
  maxPayloadBytes: number;
  reconnect: ReconnectPolicy;
  reconnectAttempts: number;
  authenticationRetryAttempts: number;
  sentGeneration: number;
  sentAt: number | null;
  state: SocketState;
  onData(payload: JsonValue): void;
  onError(error: { message: string; retryable: boolean; details?: JsonValue }): void;
  onStateChange?(state: SocketState): void;
  dispose(): void;
};

type SharedConnection = {
  target: string;
  endpoint: string;
  socket: WebSocket | null;
  generation: number;
  acknowledged: boolean;
  connecting: boolean;
  acknowledgementTimer: ReturnType<typeof setTimeout> | null;
  heartbeatTimer: ReturnType<typeof setTimeout> | null;
  heartbeatDeadlineTimer: ReturnType<typeof setTimeout> | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  operations: Map<string, TransportOperation>;
};

const DEFAULT_RECONNECT: ReconnectPolicy = {
  maxAttempts: 8,
  initialBackoffMs: 500,
  maxBackoffMs: 10_000,
};
const DEFAULT_HEALTH_CHECK = { intervalMs: 25_000, timeoutMs: 10_000 };
const DEFAULT_REQUEST_MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
const DEFAULT_SUBSCRIPTION_MAX_PAYLOAD_BYTES = 1024 * 1024;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value || "GraphQL WebSocket request failed.");
}

function isUpstreamAuthenticationFailure(value: unknown): boolean {
  const entries = Array.isArray(value) ? value : [value];
  return entries.some((entry) => {
    const error = asRecord(entry);
    if (/\bupstream http 401\b/i.test(String(error.message ?? ""))) return true;
    const extensions = asRecord(error.extensions);
    if (String(extensions.code ?? "").toLowerCase() !== "upstream_http_error") return false;
    const upstream = asRecord(extensions.upstream);
    return upstream.status === 401
      || String(upstream.status ?? "") === "401"
      || String(upstream.http_status_code ?? "") === "401";
  });
}

function isReadOnlyGraphqlDocument(document: string): boolean {
  const normalized = document.replace(/^\s*(?:#[^\n]*(?:\n|$)\s*)*/u, "");
  return normalized.startsWith("{") || /^query\b/iu.test(normalized);
}

function safeCallback(callback: (() => void) | undefined): void {
  try {
    callback?.();
  } catch {
    // Module callbacks cannot break shell-owned transport lifecycle handling.
  }
}

export function createShellGraphqlTransport(input: CreateShellGraphqlTransportInput): ShellGraphqlTransport {
  const connections = new Map<string, SharedConnection>();
  let sequence = 0;
  let stopped = false;
  let credentialGeneration = 0;
  const healthCheck = input.healthCheck ?? DEFAULT_HEALTH_CHECK;

  const updateState = (operation: TransportOperation, state: SocketState) => {
    if (operation.state === state) return;
    operation.state = state;
    safeCallback(operation.onStateChange ? () => operation.onStateChange?.(state) : undefined);
  };

  const clearAcknowledgementTimer = (connection: SharedConnection) => {
    if (connection.acknowledgementTimer !== null) clearTimeout(connection.acknowledgementTimer);
    connection.acknowledgementTimer = null;
  };

  const clearHeartbeatTimers = (connection: SharedConnection) => {
    if (connection.heartbeatTimer !== null) clearTimeout(connection.heartbeatTimer);
    if (connection.heartbeatDeadlineTimer !== null) clearTimeout(connection.heartbeatDeadlineTimer);
    connection.heartbeatTimer = null;
    connection.heartbeatDeadlineTimer = null;
  };

  function recoverConnectionAuthentication(
    connection: SharedConnection,
    socket: WebSocket,
    operation: TransportOperation,
    details: JsonValue,
  ): void {
    if (connection.socket !== socket) return;
    if (operation.authenticationRetryAttempts >= 1) {
      safeCallback(() => operation.onError({
        message: "GraphQL WebSocket authentication failed after refreshing credentials.",
        retryable: false,
        details,
      }));
      removeOperation(connection, operation, "failed", false);
      try {
        if (socket.readyState < WebSocket.CLOSING) {
          socket.close(4401, "GraphQL authentication retry failed");
        }
      } catch {
        endConnection(connection, socket, "GraphQL WebSocket authentication failed.", false);
      }
      return;
    }

    input.reportEvent?.("authentication_recovery", {
      target: connection.target,
      generation: connection.generation,
      activeOperationCount: connection.operations.size,
    });
    input.invalidateAccessToken?.(connection.target);
    clearAcknowledgementTimer(connection);
    clearHeartbeatTimers(connection);
    if (connection.reconnectTimer !== null) clearTimeout(connection.reconnectTimer);
    connection.reconnectTimer = null;
    connection.socket = null;
    connection.acknowledged = false;
    connection.connecting = false;
    connection.generation += 1;

    for (const candidate of Array.from(connection.operations.values())) {
      candidate.sentGeneration = 0;
      if (candidate === operation || candidate.persistent || candidate.retryOnReconnect) {
        candidate.authenticationRetryAttempts += 1;
        updateState(candidate, "reconnecting");
        continue;
      }
      safeCallback(() => candidate.onError({
        message: "GraphQL WebSocket credentials changed while the operation was in flight.",
        retryable: true,
      }));
      removeOperation(connection, candidate, "failed", false);
    }

    try {
      if (socket.readyState < WebSocket.CLOSING) {
        socket.close(1000, "Refreshing GraphQL credentials");
      }
    } catch {
      // The old connection is already detached locally.
    }
    if (connection.operations.size > 0) void connect(connection);
  }

  const scheduleHeartbeat = (connection: SharedConnection, socket: WebSocket) => {
    clearHeartbeatTimers(connection);
    if (stopped || connection.socket !== socket || !connection.acknowledged) return;
    connection.heartbeatTimer = setTimeout(() => {
      connection.heartbeatTimer = null;
      if (connection.socket !== socket || socket.readyState !== WebSocket.OPEN || !connection.acknowledged) return;
      try {
        socket.send(JSON.stringify({ type: "ping", payload: { source: "shell-health-check" } }));
      } catch {
        replaceConnection(connection, socket, "GraphQL WebSocket health check could not be sent.");
        return;
      }
      connection.heartbeatDeadlineTimer = setTimeout(() => {
        connection.heartbeatDeadlineTimer = null;
        replaceConnection(connection, socket, "GraphQL WebSocket health check timed out.");
      }, healthCheck.timeoutMs);
    }, healthCheck.intervalMs);
  };

  const recordActivity = (connection: SharedConnection, socket: WebSocket) => {
    if (connection.socket !== socket) return;
    scheduleHeartbeat(connection, socket);
  };

  const sendComplete = (connection: SharedConnection, operation: TransportOperation) => {
    if (
      connection.socket?.readyState === WebSocket.OPEN
      && connection.acknowledged
      && operation.sentGeneration === connection.generation
    ) {
      try {
        connection.socket.send(JSON.stringify({ id: operation.id, type: "complete" }));
      } catch {
        // Local removal is sufficient if the socket changed state.
      }
    }
  };

  const removeOperation = (
    connection: SharedConnection,
    operation: TransportOperation,
    state: SocketState,
    notifyServer = true,
  ) => {
    if (!connection.operations.delete(operation.id)) return;
    if (notifyServer) sendComplete(connection, operation);
    operation.dispose();
    updateState(operation, state);
  };

  const sendOperation = (connection: SharedConnection, operation: TransportOperation) => {
    const socket = connection.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || !connection.acknowledged) return;
    try {
      socket.send(JSON.stringify({
        id: operation.id,
        type: "subscribe",
        payload: {
          query: operation.document,
          ...(operation.operationName ? { operationName: operation.operationName } : {}),
          variables: operation.variables,
        },
      }));
    } catch {
      replaceConnection(connection, socket, "GraphQL WebSocket operation could not be sent.");
      return;
    }
    operation.sentGeneration = connection.generation;
    operation.sentAt = performance.now();
    operation.reconnectAttempts = 0;
    updateState(operation, "open");
  };

  const scheduleReconnect = (connection: SharedConnection, message: string, retryable: boolean) => {
    if (stopped) return;
    let reconnectDelay = Number.POSITIVE_INFINITY;
    for (const operation of Array.from(connection.operations.values())) {
      operation.sentGeneration = 0;
      if ((!operation.persistent && !operation.retryOnReconnect) || !retryable) {
        safeCallback(() => operation.onError({ message, retryable }));
        removeOperation(connection, operation, "failed", false);
        continue;
      }
      operation.reconnectAttempts += 1;
      if (operation.reconnectAttempts > operation.reconnect.maxAttempts) {
        safeCallback(() => operation.onError({
          message: "GraphQL WebSocket reconnect attempts were exhausted.",
          retryable: false,
        }));
        removeOperation(connection, operation, "failed", false);
        continue;
      }
      updateState(operation, "reconnecting");
      safeCallback(() => operation.onError({ message, retryable: true }));
      reconnectDelay = Math.min(
        reconnectDelay,
        Math.min(
          operation.reconnect.maxBackoffMs,
          operation.reconnect.initialBackoffMs * 2 ** (operation.reconnectAttempts - 1),
        ),
      );
    }
    if (connection.operations.size === 0 || connection.reconnectTimer !== null) return;
    connection.reconnectTimer = setTimeout(() => {
      connection.reconnectTimer = null;
      void connect(connection);
    }, Number.isFinite(reconnectDelay) ? reconnectDelay : DEFAULT_RECONNECT.initialBackoffMs);
  };

  const endConnection = (
    connection: SharedConnection,
    socket: WebSocket | null,
    message: string,
    retryable: boolean,
  ) => {
    if (socket && connection.socket !== socket) return;
    clearAcknowledgementTimer(connection);
    clearHeartbeatTimers(connection);
    connection.socket = null;
    connection.acknowledged = false;
    connection.connecting = false;
    scheduleReconnect(connection, message, retryable);
  };

  function replaceConnection(connection: SharedConnection, socket: WebSocket, message: string): void {
    if (connection.socket !== socket) return;
    input.reportEvent?.("connection_replaced", {
      target: connection.target,
      reason: message,
      activeOperationCount: connection.operations.size,
    });
    clearAcknowledgementTimer(connection);
    clearHeartbeatTimers(connection);
    connection.socket = null;
    connection.acknowledged = false;
    connection.connecting = false;
    connection.generation += 1;
    try {
      if (socket.readyState < WebSocket.CLOSING) socket.close(4408, message.slice(0, 120));
    } catch {
      // Local invalidation and reconnect scheduling are sufficient.
    }
    scheduleReconnect(connection, message, true);
  }

  const connect = async (connection: SharedConnection): Promise<void> => {
    if (
      stopped
      || connection.connecting
      || connection.reconnectTimer !== null
      || (connection.socket?.readyState === WebSocket.OPEN && connection.acknowledged)
      || connection.operations.size === 0
    ) return;
    if (typeof window === "undefined" || typeof window.WebSocket !== "function") {
      scheduleReconnect(connection, "GraphQL WebSocket is unavailable in this browser.", false);
      return;
    }
    connection.connecting = true;
    const credentialSnapshot = credentialGeneration;
    try {
      const accessToken = await input.resolveAccessToken(connection.target, input.signal);
      if (
        stopped
        || input.signal.aborted
        || connection.operations.size === 0
        || credentialSnapshot !== credentialGeneration
      ) {
        connection.connecting = false;
        if (!stopped && connection.operations.size > 0) void connect(connection);
        return;
      }
      const socket = new WebSocket(connection.endpoint, "graphql-transport-ws");
      connection.socket = socket;
      connection.generation += 1;
      connection.acknowledged = false;
      const generation = connection.generation;
      socket.onopen = () => {
        if (connection.socket !== socket || generation !== connection.generation) return;
        const baggage = graphqlRumBaggage(connection.endpoint, connection.target);
        socket.send(JSON.stringify({
          type: "connection_init",
          payload: {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              ...(baggage ? { baggage } : {}),
            },
          },
        }));
        connection.acknowledgementTimer = setTimeout(() => {
          if (connection.socket === socket && !connection.acknowledged) {
            socket.close(4408, "Connection acknowledgement timeout");
          }
        }, 15_000);
      };
      socket.onmessage = (event) => {
        if (connection.socket !== socket || generation !== connection.generation || typeof event.data !== "string") return;
        recordActivity(connection, socket);
        let message: Record<string, unknown>;
        try {
          message = asRecord(JSON.parse(event.data));
        } catch {
          socket.close(4400, "Invalid GraphQL WebSocket message");
          return;
        }
        const type = String(message.type || "");
        if (type === "ping") {
          socket.send(JSON.stringify({
            type: "pong",
            ...(message.payload === undefined ? {} : { payload: message.payload }),
          }));
          return;
        }
        if (type === "connection_ack") {
          clearAcknowledgementTimer(connection);
          connection.connecting = false;
          connection.acknowledged = true;
          input.reportEvent?.("connection_open", {
            target: connection.target,
            generation: connection.generation,
            activeOperationCount: connection.operations.size,
          });
          recordActivity(connection, socket);
          for (const operation of connection.operations.values()) sendOperation(connection, operation);
          return;
        }
        const operation = connection.operations.get(String(message.id || ""));
        if (!operation) return;
        if (new TextEncoder().encode(event.data).byteLength > operation.maxPayloadBytes) {
          safeCallback(() => operation.onError({
            message: "GraphQL WebSocket payload exceeded the configured limit.",
            retryable: false,
          }));
          removeOperation(connection, operation, "failed");
          return;
        }
        if (type === "next") {
          operation.authenticationRetryAttempts = 0;
          if (operation.sentAt !== null) {
            const elapsed = performance.now() - operation.sentAt;
            operation.sentAt = null;
            const payload = asRecord(message.payload);
            const receipt = asRecord(asRecord(payload.data).publish_async_request);
            const trace = receipt.status === "accepted" && receipt.trace_id
              ? receipt
              : asRecord(asRecord(payload.extensions).suncoast_trace);
            recordGraphqlRumTrace(
              connection.endpoint, connection.target, trace.trace_id, trace.rum_session_id, elapsed,
            );
          }
          safeCallback(() => operation.onData(message.payload as JsonValue));
        } else if (type === "error") {
          if (isUpstreamAuthenticationFailure(message.payload)) {
            recoverConnectionAuthentication(
              connection,
              socket,
              operation,
              message.payload as JsonValue,
            );
            return;
          }
          safeCallback(() => operation.onError({
            message: "The GraphQL WebSocket operation returned an error.",
            retryable: false,
            details: message.payload as JsonValue,
          }));
          removeOperation(connection, operation, "failed", false);
        } else if (type === "complete") {
          if (operation.persistent) {
            replaceConnection(connection, socket, "GraphQL subscription completed unexpectedly.");
          } else {
            safeCallback(() => operation.onError({
              message: "The GraphQL WebSocket operation completed without returning data.",
              retryable: false,
            }));
            removeOperation(connection, operation, "closed", false);
          }
        }
      };
      socket.onerror = () => {
        replaceConnection(connection, socket, "GraphQL WebSocket reported a connection error.");
      };
      socket.onclose = (event) => {
        const retryable = event.code !== 4401 && event.code !== 4403;
        input.reportEvent?.("connection_closed", {
          target: connection.target,
          code: event.code,
          retryable,
          activeOperationCount: connection.operations.size,
        });
        endConnection(
          connection,
          socket,
          retryable
            ? "GraphQL WebSocket connection was interrupted."
            : "GraphQL WebSocket authentication or authorization failed.",
          retryable,
        );
      };
    } catch (error) {
      connection.connecting = false;
      endConnection(connection, null, errorMessage(error), true);
    }
  };

  const connectionFor = (target: string): SharedConnection | null => {
    const endpoint = input.resolveWebSocketUrl(target);
    if (!endpoint) return null;
    const key = `${target}\n${endpoint}`;
    const existing = connections.get(key);
    if (existing) return existing;
    const connection: SharedConnection = {
      target,
      endpoint,
      socket: null,
      generation: 0,
      acknowledged: false,
      connecting: false,
      acknowledgementTimer: null,
      heartbeatTimer: null,
      heartbeatDeadlineTimer: null,
      reconnectTimer: null,
      operations: new Map(),
    };
    connections.set(key, connection);
    return connection;
  };

  const registerOperation = (
    target: string,
    document: string,
    operationName: string | undefined,
    variables: JsonObject,
    persistent: boolean,
    maxPayloadBytes: number,
    reconnect: ReconnectPolicy,
    onData: (payload: JsonValue) => void,
    onError: TransportOperation["onError"],
    onStateChange?: TransportOperation["onStateChange"],
  ): { connection: SharedConnection; operation: TransportOperation } | null => {
    const connection = connectionFor(target);
    if (!connection) return null;
    const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `graphql:${crypto.randomUUID()}`
      : `graphql:${Date.now()}:${++sequence}`;
    const operation: TransportOperation = {
      id,
      document,
      ...(operationName ? { operationName } : {}),
      variables,
      persistent,
      retryOnReconnect: persistent || isReadOnlyGraphqlDocument(document),
      maxPayloadBytes,
      reconnect,
      reconnectAttempts: 0,
      authenticationRetryAttempts: 0,
      sentGeneration: 0,
      sentAt: null,
      state: "connecting",
      onData,
      onError,
      ...(onStateChange ? { onStateChange } : {}),
      dispose: () => undefined,
    };
    connection.operations.set(id, operation);
    if (connection.acknowledged && connection.socket?.readyState === WebSocket.OPEN) sendOperation(connection, operation);
    else void connect(connection);
    return { connection, operation };
  };

  const executeHttp = async <TData extends JsonValue, TVariables extends JsonObject>(
    request: GraphqlRequest<TVariables>,
  ): Promise<ContractResult<GraphqlResponse<TData>>> => {
    const result = await input.http.request<GraphqlResponse<TData>>({
      target: request.target,
      path: "",
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: {
        query: request.document,
        ...(request.operationName ? { operationName: request.operationName } : {}),
        variables: request.variables ?? {},
      },
      idempotencyKey: request.idempotencyKey,
      cacheMode: request.cacheMode,
      signal: request.signal,
      timeoutMs: request.timeoutMs,
      correlationId: request.correlationId,
    });
    if (!result.ok) return result;
    return contractSuccess({ ...result.value.data, fromCache: result.value.fromCache }, result.correlationId);
  };

  const refreshConnections = (reason: string) => {
    credentialGeneration += 1;
    for (const connection of connections.values()) {
      clearAcknowledgementTimer(connection);
      clearHeartbeatTimers(connection);
      if (connection.reconnectTimer !== null) clearTimeout(connection.reconnectTimer);
      connection.reconnectTimer = null;
      const socket = connection.socket;
      connection.socket = null;
      connection.acknowledged = false;
      connection.connecting = false;
      connection.generation += 1;
      for (const operation of connection.operations.values()) {
        operation.authenticationRetryAttempts = 0;
        operation.sentGeneration = 0;
      }
      if (socket && socket.readyState < WebSocket.CLOSING) {
        socket.close(1000, reason);
      }
      if (connection.operations.size > 0) {
        scheduleReconnect(connection, `${reason}; reconnecting GraphQL WebSocket.`, true);
      }
    }
  };

  const transport: ShellGraphqlTransport = {
    async execute<TData extends JsonValue = JsonValue, TVariables extends JsonObject = JsonObject>(
      request: GraphqlRequest<TVariables>,
    ): Promise<ContractResult<GraphqlResponse<TData>>> {
      if (request.transport === "http") return executeHttp<TData, TVariables>(request);
      const requestSignal = request.signal ?? input.signal;
      if (requestSignal.aborted) {
        return contractFailure({ code: "ABORTED", message: "GraphQL WebSocket request was aborted.", retryable: false });
      }
      return await new Promise<ContractResult<GraphqlResponse<TData>>>((resolve) => {
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let registered: ReturnType<typeof registerOperation> = null;
        const dispose = () => {
          if (timer !== null) clearTimeout(timer);
          requestSignal.removeEventListener("abort", abort);
        };
        const settle = (result: ContractResult<GraphqlResponse<TData>>) => {
          if (settled) return;
          settled = true;
          dispose();
          if (registered) removeOperation(registered.connection, registered.operation, "closed");
          resolve(result);
        };
        const abort = () => settle(contractFailure({
          code: "ABORTED",
          message: "GraphQL WebSocket request was aborted.",
          retryable: false,
        }));
        registered = registerOperation(
          request.target,
          request.document,
          request.operationName,
          request.variables ?? {},
          false,
          DEFAULT_REQUEST_MAX_PAYLOAD_BYTES,
          DEFAULT_RECONNECT,
          (payload) => settle(contractSuccess({
            ...(asRecord(payload) as unknown as GraphqlResponse<TData>),
            fromCache: false,
          }, request.correlationId)),
          (error) => settle(contractFailure({
            code: error.retryable ? "NETWORK_UNAVAILABLE" : "SERVICE_UNAVAILABLE",
            message: error.message,
            retryable: error.retryable,
            ...(error.details === undefined ? {} : { details: { response: error.details } }),
          })),
        );
        if (!registered) {
          settle(contractFailure({
            code: "NOT_FOUND",
            message: `No GraphQL WebSocket endpoint is configured for ${request.target}.`,
            retryable: false,
          }));
          return;
        }
        requestSignal.addEventListener("abort", abort, { once: true });
        timer = setTimeout(() => {
          const activeConnection = registered?.connection;
          const activeSocket = activeConnection?.socket;
          settle(contractFailure({
            code: "TIMEOUT",
            message: "GraphQL WebSocket operation timed out.",
            retryable: true,
          }));
          if (activeConnection && activeSocket) {
            replaceConnection(activeConnection, activeSocket, "GraphQL WebSocket operation timed out.");
          }
        }, request.timeoutMs ?? 30_000);
      });
    },

    async subscribe<TPayload extends JsonValue = JsonValue>(
      request: ShellGraphqlSubscriptionRequest<TPayload>,
    ): Promise<ContractResult<RealtimeSubscription<TPayload>>> {
      const requestSignal = request.signal ?? input.signal;
      if (requestSignal.aborted) {
        return contractFailure({ code: "ABORTED", message: "GraphQL WebSocket subscription was aborted.", retryable: false });
      }
      let registered: ReturnType<typeof registerOperation> = null;
      const close = () => {
        if (!registered) return;
        const current = registered;
        registered = null;
        requestSignal.removeEventListener("abort", close);
        removeOperation(current.connection, current.operation, "closed");
      };
      registered = registerOperation(
        request.target,
        request.document,
        request.operationName,
        request.variables ?? {},
        true,
        request.maxPayloadBytes ?? DEFAULT_SUBSCRIPTION_MAX_PAYLOAD_BYTES,
        request.reconnect ?? DEFAULT_RECONNECT,
        (payload) => safeCallback(() => request.onData(payload as TPayload)),
        (error) => safeCallback(request.onError ? () => request.onError?.(error) : undefined),
        request.onStateChange,
      );
      if (!registered) {
        return contractFailure({
          code: "NOT_FOUND",
          message: `No GraphQL WebSocket endpoint is configured for ${request.target}.`,
          retryable: false,
        });
      }
      registered.operation.dispose = () => requestSignal.removeEventListener("abort", close);
      requestSignal.addEventListener("abort", close, { once: true });
      return contractSuccess({
        id: registered.operation.id,
        close,
        getState: () => registered?.operation.state ?? "closed",
      });
    },

    refreshConnectionContext(): void {
      refreshConnections("Shell connection context changed");
    },
  };

  const unsubscribeCredentialChanges = input.subscribeCredentialChanges(() => {
    refreshConnections("Shell credentials changed");
  });

  input.signal.addEventListener("abort", () => {
    stopped = true;
    unsubscribeCredentialChanges();
    for (const connection of connections.values()) {
      clearAcknowledgementTimer(connection);
      clearHeartbeatTimers(connection);
      if (connection.reconnectTimer !== null) clearTimeout(connection.reconnectTimer);
      connection.reconnectTimer = null;
      const socket = connection.socket;
      connection.socket = null;
      if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, "Shell runtime stopped");
      for (const operation of Array.from(connection.operations.values())) {
        removeOperation(connection, operation, "closed", false);
      }
    }
    connections.clear();
  }, { once: true });

  return transport;
}
