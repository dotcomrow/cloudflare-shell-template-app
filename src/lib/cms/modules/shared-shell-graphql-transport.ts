"use client";

import type { ShellGraphqlTransport } from "./shell-graphql-transport";

type RegisteredTransport = {
  transport: ShellGraphqlTransport;
  priority: number;
  sequence: number;
};

const registeredTransports = new Set<RegisteredTransport>();
let registrationSequence = 0;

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

export function refreshSharedShellGraphqlConnectionContext(): void {
  for (const registration of registeredTransports) {
    registration.transport.refreshConnectionContext();
  }
}
