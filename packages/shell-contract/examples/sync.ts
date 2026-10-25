import type {
  ShellRuntimeV1,
  SyncCapabilityConfiguration,
  SyncOperation,
} from "@dotcomrow/shell-contract";

export const syncCapabilityConfiguration: SyncCapabilityConfiguration = {
  operations: [
    {
      type: "example.content.refresh",
      version: "1.0.0",
      description: "Refreshes the current public content revision through a same-origin shell API.",
      safety: "read",
      executionKinds: ["http"],
      targets: ["shell"],
      httpMethods: ["GET"],
      httpPaths: ["/api/cache/version"],
      automaticReplay: true,
      requiresForeground: false,
      requiresConfirmation: false,
    },
  ],
  maxQueuedOperations: 25,
  maxPayloadBytes: 32768,
  maxResultBytes: 32768,
  purgePendingOnIdentityChange: true,
};

export async function queueContentRefresh(runtime: ShellRuntimeV1) {
  const operation: SyncOperation<{ requestedAt: string }> = {
    type: "example.content.refresh",
    version: "1.0.0",
    payload: { requestedAt: new Date().toISOString() },
    execution: {
      kind: "http",
      request: {
        target: "shell",
        path: "/api/cache/version",
        method: "GET",
        cacheMode: "refresh",
      },
    },
    safety: "read",
    conflictPolicy: "server-wins",
    deduplicationKey: "current-content-version",
    requiresForeground: false,
    requiresConfirmation: false,
    retry: {
      maxAttempts: 5,
      initialDelayMs: 1000,
      maxDelayMs: 60000,
      backoffMultiplier: 2,
      retryableCodes: ["NETWORK_UNAVAILABLE", "RATE_LIMITED", "SERVICE_UNAVAILABLE", "TIMEOUT"],
    },
  };

  return runtime.services.sync.enqueue(operation);
}
