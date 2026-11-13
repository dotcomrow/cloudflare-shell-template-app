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
} from "@dotcomrow/shell-contract";

type CreateShellGraphqlTransportInput = {
  signal: AbortSignal;
  http: HttpService;
  resolveWebSocketUrl(target: string): string;
  resolveAccessToken(target: string, signal: AbortSignal): Promise<string>;
};

type PendingRequest = {
  resolve(result: ContractResult<GraphqlResponse<JsonValue>>): void;
  dispose(): void;
};

function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : String(value || "GraphQL WebSocket request failed.");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function createShellGraphqlTransport(input: CreateShellGraphqlTransportInput): GraphqlService {
  let socket: WebSocket | null = null;
  let socketTarget = "";
  let acknowledged = false;
  let connecting: Promise<void> | null = null;
  let requestSequence = 0;
  const pending = new Map<string, PendingRequest>();

  const failPending = (message: string) => {
    for (const request of pending.values()) {
      request.dispose();
      request.resolve(contractFailure({
        code: "NETWORK_UNAVAILABLE",
        message,
        retryable: true,
      }));
    }
    pending.clear();
  };

  const closeSocket = (reason = "Shell GraphQL transport closed") => {
    const activeSocket = socket;
    socket = null;
    socketTarget = "";
    acknowledged = false;
    connecting = null;
    if (activeSocket && activeSocket.readyState < 2) activeSocket.close(1000, reason);
    failPending(reason);
  };

  input.signal.addEventListener("abort", () => closeSocket("Shell runtime stopped"), { once: true });

  const ensureSocket = async (target: string, signal: AbortSignal): Promise<WebSocket> => {
    if (socket && socketTarget === target && acknowledged && socket.readyState === WebSocket.OPEN) {
      return socket;
    }
    if (socket && socketTarget !== target) closeSocket("GraphQL WebSocket target changed");
    if (!connecting) {
      connecting = (async () => {
        if (typeof window === "undefined" || typeof window.WebSocket !== "function") {
          throw new Error("GraphQL WebSocket is unavailable in this browser.");
        }
        const endpoint = input.resolveWebSocketUrl(target);
        if (!endpoint) throw new Error(`No GraphQL WebSocket endpoint is configured for ${target}.`);
        const accessToken = await input.resolveAccessToken(target, signal);
        if (signal.aborted || input.signal.aborted) throw new Error("GraphQL WebSocket request was aborted.");

        await new Promise<void>((resolve, reject) => {
          const nextSocket = new WebSocket(endpoint, "graphql-transport-ws");
          socket = nextSocket;
          socketTarget = target;
          acknowledged = false;
          let settled = false;
          const settleError = (message: string) => {
            if (!settled) {
              settled = true;
              reject(new Error(message));
            }
          };
          nextSocket.onopen = () => {
            nextSocket.send(JSON.stringify({
              type: "connection_init",
              payload: { headers: { Authorization: `Bearer ${accessToken}` } },
            }));
          };
          nextSocket.onmessage = (event) => {
            if (socket !== nextSocket || typeof event.data !== "string") return;
            const message = asRecord(JSON.parse(event.data));
            const type = String(message.type || "");
            if (type === "ping") {
              nextSocket.send(JSON.stringify({ type: "pong", ...(message.payload === undefined ? {} : { payload: message.payload }) }));
              return;
            }
            if (type === "connection_ack") {
              acknowledged = true;
              if (!settled) {
                settled = true;
                resolve();
              }
              return;
            }
            const id = String(message.id || "");
            const request = pending.get(id);
            if (!request) return;
            if (type === "next") {
              const payload = asRecord(message.payload);
              request.dispose();
              pending.delete(id);
              request.resolve(contractSuccess({
                ...(payload as unknown as GraphqlResponse<JsonValue>),
                fromCache: false,
              }));
              nextSocket.send(JSON.stringify({ id, type: "complete" }));
            } else if (type === "error") {
              request.dispose();
              pending.delete(id);
              request.resolve(contractFailure({
                code: "SERVICE_UNAVAILABLE",
                message: "The GraphQL WebSocket operation returned an error.",
                retryable: false,
                details: { response: message.payload as JsonValue },
              }));
            }
          };
          nextSocket.onerror = () => settleError("GraphQL WebSocket connection failed.");
          nextSocket.onclose = () => {
            if (socket === nextSocket) {
              socket = null;
              socketTarget = "";
              acknowledged = false;
              connecting = null;
            }
            settleError("GraphQL WebSocket connection closed before acknowledgement.");
            failPending("GraphQL WebSocket connection closed before the operation completed.");
          };
        });
      })().finally(() => {
        connecting = null;
      });
    }
    await connecting;
    if (!socket || !acknowledged || socket.readyState !== WebSocket.OPEN) {
      throw new Error("GraphQL WebSocket did not become ready.");
    }
    return socket;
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

  return {
    async execute<TData extends JsonValue = JsonValue, TVariables extends JsonObject = JsonObject>(
      request: GraphqlRequest<TVariables>,
    ): Promise<ContractResult<GraphqlResponse<TData>>> {
      if (request.transport !== "websocket") return executeHttp<TData, TVariables>(request);
      const requestSignal = request.signal ?? input.signal;
      if (requestSignal.aborted) {
        return contractFailure({ code: "ABORTED", message: "GraphQL WebSocket request was aborted.", retryable: false });
      }
      try {
        const activeSocket = await ensureSocket(request.target, requestSignal);
        const id = `graphql-${++requestSequence}`;
        return await new Promise<ContractResult<GraphqlResponse<TData>>>((resolve) => {
          let timer: ReturnType<typeof setTimeout> | null = null;
          const abort = () => settle(contractFailure({ code: "ABORTED", message: "GraphQL WebSocket request was aborted.", retryable: false }));
          const dispose = () => {
            if (timer !== null) clearTimeout(timer);
            requestSignal.removeEventListener("abort", abort);
          };
          const settle = (result: ContractResult<GraphqlResponse<JsonValue>>) => {
            dispose();
            pending.delete(id);
            resolve(result as ContractResult<GraphqlResponse<TData>>);
          };
          pending.set(id, { resolve: settle, dispose });
          requestSignal.addEventListener("abort", abort, { once: true });
          timer = setTimeout(() => settle(contractFailure({
            code: "TIMEOUT",
            message: "GraphQL WebSocket operation timed out.",
            retryable: true,
          })), request.timeoutMs ?? 30_000);
          activeSocket.send(JSON.stringify({
            id,
            type: "subscribe",
            payload: {
              query: request.document,
              ...(request.operationName ? { operationName: request.operationName } : {}),
              variables: request.variables ?? {},
            },
          }));
        });
      } catch (error) {
        return contractFailure({
          code: requestSignal.aborted ? "ABORTED" : "NETWORK_UNAVAILABLE",
          message: errorMessage(error),
          retryable: !requestSignal.aborted,
          details: { target: request.target },
        });
      }
    },
  };
}
