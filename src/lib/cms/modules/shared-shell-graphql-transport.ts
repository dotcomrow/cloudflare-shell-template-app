"use client";

import type { GraphqlRequest, JsonObject, JsonValue } from "@dotcomrow/shell-contract";
import type { ShellGraphqlTransport } from "./shell-graphql-transport";
import type { ShellGraphqlSubscriptionRequest } from "./shell-graphql-transport";

type RegisteredTransport = {
  transport: ShellGraphqlTransport;
  priority: number;
  sequence: number;
};

const registeredTransports = new Set<RegisteredTransport>();
let registrationSequence = 0;

type PooledTransport = {
  controller: AbortController;
  consumers: number;
  transport: ShellGraphqlTransport;
};

const pooledTransports = new Map<string, PooledTransport>();

export function acquireSharedShellGraphqlTransport(
  key: string,
  consumerSignal: AbortSignal,
  create: (signal: AbortSignal) => ShellGraphqlTransport,
): { transport: ShellGraphqlTransport; sharedTransport: ShellGraphqlTransport } {
  let pooled = pooledTransports.get(key);
  if (!pooled) {
    const controller = new AbortController();
    pooled = {
      controller,
      consumers: 0,
      transport: create(controller.signal),
    };
    pooledTransports.set(key, pooled);
  }
  const entry = pooled;
  entry.consumers += 1;

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    entry.consumers = Math.max(0, entry.consumers - 1);
    if (entry.consumers === 0 && pooledTransports.get(key) === entry) {
      pooledTransports.delete(key);
      entry.controller.abort();
    }
  };
  if (consumerSignal.aborted) release();
  else consumerSignal.addEventListener("abort", release, { once: true });

  const transport: ShellGraphqlTransport = {
    async execute<TData extends JsonValue = JsonValue, TVariables extends JsonObject = JsonObject>(
      request: GraphqlRequest<TVariables>,
    ) {
      return entry.transport.execute<TData, TVariables>({
        ...request,
        signal: request.signal ?? consumerSignal,
      });
    },
    async subscribe<TPayload extends JsonValue = JsonValue>(
      request: ShellGraphqlSubscriptionRequest<TPayload>,
    ) {
      return entry.transport.subscribe<TPayload>({
        ...request,
        signal: request.signal ?? consumerSignal,
      });
    },
    refreshConnectionContext() {
      entry.transport.refreshConnectionContext();
    },
  };

  return { transport, sharedTransport: entry.transport };
}

export function registerSharedShellGraphqlTransport(
  transport: ShellGraphqlTransport,
  input: { signal: AbortSignal; priority?: number },
): () => void {
  const registration: RegisteredTransport = {
    transport,
    priority: input.priority ?? 0,
    sequence: ++registrationSequence,
  };
  registeredTransports.add(registration);
  const unregister = () => registeredTransports.delete(registration);
  input.signal.addEventListener("abort", unregister, { once: true });
  return unregister;
}

export function getSharedShellGraphqlTransport(): ShellGraphqlTransport | null {
  return Array.from(registeredTransports)
    .sort((left, right) => right.priority - left.priority || right.sequence - left.sequence)[0]
    ?.transport ?? null;
}

/** Refreshes only the dedicated browser-subscription lane registered above. */
export function refreshSharedShellGraphqlConnectionContext(): void {
  const transports = new Set(
    Array.from(registeredTransports, (registration) => registration.transport),
  );
  for (const transport of transports) {
    transport.refreshConnectionContext();
  }
}
