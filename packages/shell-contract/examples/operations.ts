import type {
  OperationRequest,
  OperationsCapabilityConfiguration,
  ShellRuntimeV1,
} from "../src/index.js";

export const operationsCapabilityConfiguration: OperationsCapabilityConfiguration = {
  target: "platform-graphql",
  realtimeTarget: "platform-graphql",
  submitOperationName: "SubmitPlatformOperation",
  getOperationName: "GetPlatformOperation",
  listOperationName: "ListPlatformOperations",
  cancelOperationName: "CancelPlatformOperation",
  retryOperationName: "RetryPlatformOperation",
  streamOperationName: "StreamPlatformOperation",
  maxOutstandingOperations: 25,
  maxPayloadBytes: 65_536,
  maxResultBytes: 262_144,
  pollFallbackMs: 5_000,
  operations: [{
    type: "example.background-task",
    version: "1.0.0",
    description: "Runs a versioned background task through a declared handler.",
    handler: "example-worker",
    operation: "execute",
    requestSchema: { uri: "./schemas/background-task-request.schema.json" },
    resultSchema: { uri: "./schemas/background-task-result.schema.json" },
    progressSchema: { uri: "./schemas/background-task-progress.schema.json" },
    safety: "idempotent-write",
    idempotencyRequired: true,
    offlineEligible: true,
    cancelable: true,
    defaultPriority: "normal",
    allowedPriorities: ["normal", "low"],
    maxPayloadBytes: 16_384,
    maxResultBytes: 262_144,
    defaultTimeoutSeconds: 900,
    maxQueueSeconds: 3_600,
    maxAttempts: 3,
    requiresForeground: false,
    requiresConfirmation: false,
  }],
};

export async function submitBackgroundTask(
  runtime: ShellRuntimeV1,
  payload: { task: string; parameters?: Record<string, string> },
) {
  const request: OperationRequest<typeof payload> = {
    type: "example.background-task",
    version: "1.0.0",
    payload,
    idempotencyKey: crypto.randomUUID(),
    priority: "normal",
    correlationId: crypto.randomUUID(),
  };
  return runtime.services.operations.submit(request);
}
