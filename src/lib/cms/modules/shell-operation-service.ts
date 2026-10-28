"use client";

import { contractFailure, contractSuccess } from "@dotcomrow/shell-contract";
import type {
  AuthSnapshot,
  ContractCallOptions,
  ContractErrorCode,
  ContractResult,
  GraphqlService,
  JsonObject,
  JsonValue,
  OperationDeclaration,
  OperationListOptions,
  OperationPriority,
  OperationReceipt,
  OperationRequest,
  OperationRetryOptions,
  OperationService,
  OperationState,
  OperationSubmitOptions,
  RealtimeSubscription,
} from "@dotcomrow/shell-contract";

type OperationPolicy = {
  target: string;
  realtimeTarget: string;
  submitOperationName: string;
  getOperationName: string;
  listOperationName: string;
  cancelOperationName?: string;
  retryOperationName?: string;
  streamOperationName: string;
  operations: OperationDeclaration[];
  maxOutstandingOperations: number;
  maxPayloadBytes: number;
  maxResultBytes: number;
  pollFallbackMs: number;
};

type CreateShellOperationServiceInput = {
  signal: AbortSignal;
  policy: OperationPolicy;
  app: {
    appId: string;
    siteKey: string;
    releaseChannel: string;
    tenantId?: string;
    organizationId?: string;
  };
  moduleKey: string;
  auth: { getSnapshot(): AuthSnapshot };
  graphql: GraphqlService;
};

const TERMINAL_STATES = new Set<OperationState>([
  "succeeded",
  "failed",
  "cancelled",
  "expired",
  "dead-lettered",
]);

const SUBMIT_DOCUMENT = `
mutation SubmitPlatformOperation($input: json!) {
  publish_async_request(input: $input)
}`;

const GET_DOCUMENT = `
query GetPlatformOperation($operationId: String!) {
  graphql_client_async_messages(where: {request_id: {_eq: $operationId}}, limit: 1) {
    request_id client_id status request_payload response_payload error_payload metadata
    created_at updated_at completed_at expires_at
    operation_type operation_version priority not_before
    attempt_count max_attempts cancel_requested_at leased_at started_at next_attempt_at
  }
}`;

const LIST_DOCUMENT = `
query ListPlatformOperations($limit: Int!) {
  graphql_client_async_messages(order_by: {updated_at: desc}, limit: $limit) {
    request_id client_id status request_payload response_payload error_payload metadata
    created_at updated_at completed_at expires_at
    operation_type operation_version priority not_before
    attempt_count max_attempts cancel_requested_at leased_at started_at next_attempt_at
  }
}`;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function asInteger(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(asString(value), 10);
  return Number.isFinite(parsed) ? Math.floor(parsed) : fallback;
}

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, asInteger(value, fallback)));
}

function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function contractKey(value: unknown): string {
  const candidate = asString(value).toLowerCase();
  return /^[a-z0-9][a-z0-9._-]+$/.test(candidate) ? candidate : "";
}

function graphqlName(value: unknown): string {
  const candidate = asString(value);
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(candidate) ? candidate : "";
}

function schemaReference(value: unknown): { uri: string; integrity?: string } | null {
  const source = asRecord(value);
  const uri = asString(source.uri);
  if (!uri) return null;
  const integrity = asString(source.integrity);
  return { uri, ...(integrity ? { integrity } : {}) };
}

function parseDeclaration(value: unknown): OperationDeclaration | null {
  const source = asRecord(value);
  const type = contractKey(source.type);
  const version = asString(source.version);
  const handler = contractKey(source.handler);
  const operation = contractKey(source.operation);
  const requestSchema = schemaReference(source.requestSchema);
  const resultSchema = schemaReference(source.resultSchema);
  const priorities = Array.isArray(source.allowedPriorities)
    ? source.allowedPriorities.map((entry) => asString(entry)).filter((entry): entry is OperationPriority => (
      ["urgent", "high", "normal", "low", "bulk"].includes(entry)
    ))
    : [];
  const defaultPriority = asString(source.defaultPriority) as OperationPriority;
  if (!type || !version || !handler || !operation || !requestSchema || !resultSchema || !priorities.includes(defaultPriority)) return null;
  const progressSchema = schemaReference(source.progressSchema);
  return {
    type,
    version,
    description: asString(source.description),
    handler,
    operation,
    requestSchema,
    resultSchema,
    ...(progressSchema ? { progressSchema } : {}),
    safety: source.safety === "read" || source.safety === "destructive" ? source.safety : "idempotent-write",
    idempotencyRequired: source.idempotencyRequired === true,
    offlineEligible: source.offlineEligible === true,
    cancelable: source.cancelable === true,
    defaultPriority,
    allowedPriorities: priorities,
    maxPayloadBytes: boundedInteger(source.maxPayloadBytes, 64 * 1024, 1, 2 * 1024 * 1024),
    maxResultBytes: boundedInteger(source.maxResultBytes, 256 * 1024, 1, 2 * 1024 * 1024),
    defaultTimeoutSeconds: boundedInteger(source.defaultTimeoutSeconds, 900, 1, 7 * 24 * 60 * 60),
    maxQueueSeconds: boundedInteger(source.maxQueueSeconds, 3600, 1, 30 * 24 * 60 * 60),
    maxAttempts: boundedInteger(source.maxAttempts, 3, 1, 100),
    requiresForeground: source.requiresForeground === true,
    requiresConfirmation: source.requiresConfirmation === true,
  };
}

export function parseShellOperationsCapabilityPolicy(value: JsonObject | undefined): OperationPolicy {
  const source = asRecord(value);
  const operations = Array.isArray(source.operations)
    ? source.operations.map(parseDeclaration).filter((entry): entry is OperationDeclaration => Boolean(entry))
    : [];
  return {
    target: contractKey(source.target),
    realtimeTarget: contractKey(source.realtimeTarget),
    submitOperationName: graphqlName(source.submitOperationName),
    getOperationName: graphqlName(source.getOperationName),
    listOperationName: graphqlName(source.listOperationName),
    ...(graphqlName(source.cancelOperationName) ? { cancelOperationName: graphqlName(source.cancelOperationName) } : {}),
    ...(graphqlName(source.retryOperationName) ? { retryOperationName: graphqlName(source.retryOperationName) } : {}),
    streamOperationName: graphqlName(source.streamOperationName),
    operations,
    maxOutstandingOperations: boundedInteger(source.maxOutstandingOperations, 25, 1, 10_000),
    maxPayloadBytes: boundedInteger(source.maxPayloadBytes, 64 * 1024, 1024, 2 * 1024 * 1024),
    maxResultBytes: boundedInteger(source.maxResultBytes, 256 * 1024, 1024, 2 * 1024 * 1024),
    pollFallbackMs: boundedInteger(source.pollFallbackMs, 5000, 1000, 300_000),
  };
}

export function shellOperationsSupported(policy: OperationPolicy): boolean {
  return typeof window !== "undefined"
    && Boolean(policy.target && policy.realtimeTarget)
    && Boolean(policy.submitOperationName && policy.getOperationName && policy.listOperationName && policy.streamOperationName)
    && policy.operations.length > 0;
}

function normalizeState(value: unknown): OperationState {
  switch (asString(value).toLowerCase()) {
    case "accepted": return "accepted";
    case "scheduled": return "scheduled";
    case "leased": return "leased";
    case "running": return "running";
    case "retry-scheduled":
    case "retry_scheduled": return "retry-scheduled";
    case "completed":
    case "succeeded": return "succeeded";
    case "cancel-requested":
    case "cancel_requested": return "cancel-requested";
    case "cancelled":
    case "canceled": return "cancelled";
    case "expired": return "expired";
    case "dead-lettered":
    case "dead_lettered": return "dead-lettered";
    case "error":
    case "failed": return "failed";
    default: return "queued";
  }
}

function normalizePriority(value: unknown): OperationPriority {
  const priority = asString(value).toLowerCase();
  return ["urgent", "high", "normal", "low", "bulk"].includes(priority)
    ? priority as OperationPriority
    : "normal";
}

const CONTRACT_ERROR_CODES = new Set<ContractErrorCode>([
  "ABORTED",
  "AUTHENTICATION_REQUIRED",
  "AUTHORIZATION_DENIED",
  "CAPABILITY_UNAVAILABLE",
  "CONFLICT",
  "INCOMPATIBLE_CONTRACT",
  "INVALID_INPUT",
  "NETWORK_UNAVAILABLE",
  "NOT_FOUND",
  "OFFLINE_NOT_SUPPORTED",
  "QUOTA_EXCEEDED",
  "RATE_LIMITED",
  "SCHEMA_MISMATCH",
  "SERVICE_UNAVAILABLE",
  "TIMEOUT",
  "UPDATE_REQUIRED",
  "UNKNOWN",
]);

function normalizeErrorCode(value: unknown): ContractErrorCode {
  const code = asString(value).toUpperCase() as ContractErrorCode;
  return CONTRACT_ERROR_CODES.has(code) ? code : "UNKNOWN";
}

function toReceipt(
  rowValue: unknown,
  input: CreateShellOperationServiceInput,
  fallbackDeclaration?: OperationDeclaration,
): OperationReceipt {
  const row = asRecord(rowValue);
  const requestEnvelope = asRecord(row.request_payload);
  const route = asRecord(requestEnvelope.route);
  const requestOptions = asRecord(requestEnvelope.options);
  const envelopeMetadata = asRecord(requestEnvelope.metadata);
  const metadata = { ...envelopeMetadata, ...asRecord(row.metadata) };
  const declaration = input.policy.operations.find((entry) => (
    entry.handler === asString(route.handler) && entry.operation === asString(route.operation)
  )) ?? fallbackDeclaration;
  const state = normalizeState(row.status);
  const errorPayload = asRecord(row.error_payload);
  const progressPayload = asRecord(metadata.progress);
  const progressSequence = asInteger(progressPayload.sequence, -1);
  return {
    operationId: asString(row.request_id),
    operationType: asString(
      row.operation_type,
      asString(metadata.operation_type, declaration?.type ?? asString(route.operation, "unknown.operation")),
    ),
    operationVersion: asString(
      row.operation_version,
      asString(metadata.operation_version, declaration?.version ?? "1.0.0"),
    ),
    state,
    priority: normalizePriority(row.priority ?? metadata.priority ?? requestOptions.priority),
    submittedAt: asString(row.created_at, asString(requestEnvelope.submitted_at, new Date().toISOString())),
    updatedAt: asString(row.updated_at, new Date().toISOString()),
    ...(asString(row.not_before, asString(requestOptions.not_before)) ? {
      notBefore: asString(row.not_before, asString(requestOptions.not_before)),
    } : {}),
    ...(asString(row.expires_at) ? { expiresAt: asString(row.expires_at) } : {}),
    ...(asString(row.leased_at, asString(metadata.leased_at)) ? {
      leasedAt: asString(row.leased_at, asString(metadata.leased_at)),
    } : {}),
    ...(asString(row.started_at, asString(metadata.started_at)) ? {
      startedAt: asString(row.started_at, asString(metadata.started_at)),
    } : {}),
    ...(asString(row.completed_at) ? { completedAt: asString(row.completed_at) } : {}),
    ...(asString(row.next_attempt_at, asString(metadata.next_attempt_at)) ? {
      nextAttemptAt: asString(row.next_attempt_at, asString(metadata.next_attempt_at)),
    } : {}),
    attemptCount: Math.max(0, asInteger(row.attempt_count, asInteger(metadata.attempt_count, 0))),
    maxAttempts: Math.max(1, asInteger(
      row.max_attempts,
      asInteger(metadata.max_attempts, declaration?.maxAttempts ?? 1),
    )),
    ...(asInteger(metadata.queue_position, -1) >= 0 ? { queuePosition: asInteger(metadata.queue_position, 0) } : {}),
    ...(asString(metadata.estimated_start_at) ? { estimatedStartAt: asString(metadata.estimated_start_at) } : {}),
    cancelable: declaration?.cancelable === true
      && state !== "cancel-requested"
      && !TERMINAL_STATES.has(state),
    ...(progressSequence >= 0 ? {
      progress: {
        sequence: progressSequence,
        ...(typeof progressPayload.percent === "number" ? { percent: progressPayload.percent } : {}),
        ...(asString(progressPayload.message) ? { message: asString(progressPayload.message) } : {}),
        ...(progressPayload.payload !== undefined ? { payload: progressPayload.payload as JsonValue } : {}),
        updatedAt: asString(progressPayload.updated_at, asString(row.updated_at, new Date().toISOString())),
      },
    } : {}),
    ...(row.response_payload !== null && row.response_payload !== undefined ? { result: row.response_payload as JsonValue } : {}),
    ...(Object.keys(errorPayload).length > 0 ? {
      error: {
        code: normalizeErrorCode(errorPayload.code),
        message: asString(errorPayload.message, asString(errorPayload.error, "Operation failed.")),
        retryable: errorPayload.retryable === true,
        details: errorPayload as JsonObject,
      },
    } : {}),
    ...(asString(metadata.correlation_id, asString(requestEnvelope.correlation_id)) ? {
      correlationId: asString(metadata.correlation_id, asString(requestEnvelope.correlation_id)),
    } : {}),
    owner: {
      appId: asString(metadata.app_id, input.app.appId),
      siteKey: asString(metadata.site_key, input.app.siteKey),
      releaseChannel: asString(metadata.release_channel, input.app.releaseChannel),
      moduleKey: asString(metadata.module_key, input.moduleKey),
      subject: asString(row.client_id, input.auth.getSnapshot().subject ?? "anonymous"),
      ...(input.app.tenantId ? { tenantId: input.app.tenantId } : {}),
      ...(input.app.organizationId ? { organizationId: input.app.organizationId } : {}),
    },
  };
}

function failure<T>(code: "AUTHENTICATION_REQUIRED" | "AUTHORIZATION_DENIED" | "CAPABILITY_UNAVAILABLE" | "INVALID_INPUT" | "NOT_FOUND" | "QUOTA_EXCEEDED" | "SCHEMA_MISMATCH" | "SERVICE_UNAVAILABLE", message: string): ContractResult<T> {
  return contractFailure({ code, message, retryable: code === "SERVICE_UNAVAILABLE" });
}

export function createShellOperationService(input: CreateShellOperationServiceInput): OperationService {
  const getReceipt = async <TResult extends JsonValue = JsonValue>(
    operationId: string,
    options?: ContractCallOptions,
  ): Promise<ContractResult<OperationReceipt<TResult> | null>> => {
    const normalizedId = asString(operationId);
    if (!normalizedId) return failure("INVALID_INPUT", "operationId is required.");
    const response = await input.graphql.execute<Record<string, JsonValue>>({
      target: input.policy.target,
      document: GET_DOCUMENT,
      operationName: input.policy.getOperationName,
      variables: { operationId: normalizedId },
      ...options,
    });
    if (!response.ok) return response;
    const data = asRecord(response.value.data);
    const rows = Array.isArray(data.graphql_client_async_messages) ? data.graphql_client_async_messages : [];
    return contractSuccess(
      rows.length ? toReceipt(rows[0], input) as OperationReceipt<TResult> : null,
      response.correlationId,
    );
  };

  const invokeLifecycleAction = async (
    operationId: string,
    operationName: string | undefined,
    field: "cancel_async_operation" | "retry_async_operation",
    options?: ContractCallOptions,
  ): Promise<ContractResult<OperationReceipt>> => {
    if (!operationName) return failure("CAPABILITY_UNAVAILABLE", `${field} is not declared by the module manifest.`);
    const document = `mutation ${operationName}($input: json!) { ${field}(input: $input) }`;
    const response = await input.graphql.execute<Record<string, JsonValue>>({
      target: input.policy.target,
      document,
      operationName,
      variables: { input: { operation_id: operationId } },
      ...options,
    });
    if (!response.ok) return response;
    const payload = asRecord(asRecord(response.value.data)[field]);
    const receiptResult = await getReceipt(asString(payload.operation_id, operationId), options);
    if (!receiptResult.ok) return receiptResult;
    return receiptResult.value
      ? contractSuccess(receiptResult.value, response.correlationId)
      : failure("NOT_FOUND", `Operation ${operationId} was not found after ${field}.`);
  };

  return {
    async submit<TPayload extends JsonObject = JsonObject, TResult extends JsonValue = JsonValue>(
      request: OperationRequest<TPayload>,
      options?: OperationSubmitOptions,
    ): Promise<ContractResult<OperationReceipt<TResult>>> {
      const snapshot = input.auth.getSnapshot();
      if (snapshot.status !== "authenticated" || !snapshot.subject) {
        return failure("AUTHENTICATION_REQUIRED", "Authentication is required to submit durable work.");
      }
      const declaration = input.policy.operations.find((entry) => entry.type === request.type && entry.version === request.version);
      if (!declaration) return failure("AUTHORIZATION_DENIED", `Operation ${request.type}@${request.version} is not declared by the module manifest.`);
      if (declaration.requiresForeground && document.visibilityState !== "visible") {
        return failure("CAPABILITY_UNAVAILABLE", "This operation requires a visible foreground application.");
      }
      if (declaration.requiresConfirmation && options?.confirmed !== true) {
        return failure("AUTHORIZATION_DENIED", "This operation requires explicit user confirmation.");
      }
      if (declaration.idempotencyRequired && !asString(request.idempotencyKey)) {
        return failure("INVALID_INPUT", "This operation requires a stable idempotency key.");
      }
      const priority = request.priority ?? declaration.defaultPriority;
      if (!declaration.allowedPriorities.includes(priority)) {
        return failure("AUTHORIZATION_DENIED", `Priority ${priority} is not allowed for ${request.type}.`);
      }
      const payloadBytes = jsonBytes(request.payload);
      if (payloadBytes > declaration.maxPayloadBytes || payloadBytes > input.policy.maxPayloadBytes) {
        return failure("QUOTA_EXCEEDED", "Operation payload exceeds the declared manifest limit.");
      }
      const now = new Date();
      const expiresAt = request.expiresAt
        ? new Date(request.expiresAt)
        : new Date(now.getTime() + declaration.maxQueueSeconds * 1000);
      if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= now) {
        return failure("INVALID_INPUT", "Operation expiresAt must be a future ISO timestamp.");
      }
      const correlationId = asString(request.correlationId, crypto.randomUUID());
      const metadata: JsonObject = {
        ...(request.metadata ?? {}),
        operation_type: declaration.type,
        operation_version: declaration.version,
        app_id: input.app.appId,
        site_key: input.app.siteKey,
        release_channel: input.app.releaseChannel,
        module_key: input.moduleKey,
        priority,
        max_attempts: declaration.maxAttempts,
        cancelable: declaration.cancelable,
        correlation_id: correlationId,
        ...(input.app.tenantId ? { tenant_id: input.app.tenantId } : {}),
        ...(input.app.organizationId ? { organization_id: input.app.organizationId } : {}),
      };
      const actionInput: JsonObject = {
        ...(asString(request.idempotencyKey) ? { request_id: request.idempotencyKey as string } : {}),
        handler: declaration.handler,
        operation: declaration.operation,
        payload: request.payload,
        metadata,
        priority,
        expires_at: expiresAt.toISOString(),
        ...(request.notBefore ? { not_before: request.notBefore } : {}),
      };
      const response = await input.graphql.execute<Record<string, JsonValue>>({
        target: input.policy.target,
        document: SUBMIT_DOCUMENT,
        operationName: input.policy.submitOperationName,
        variables: { input: actionInput },
        idempotencyKey: request.idempotencyKey,
        correlationId,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      if (!response.ok) return response;
      const accepted = asRecord(asRecord(response.value.data).publish_async_request);
      const operationId = asString(accepted.request_id);
      if (!operationId) return failure("SCHEMA_MISMATCH", "Operation ingress did not return request_id.");
      const receipt = toReceipt({
        request_id: operationId,
        client_id: asString(accepted.client_id, snapshot.subject),
        status: asString(accepted.status, "accepted") === "duplicate" ? "queued" : "accepted",
        request_payload: {
          route: { handler: declaration.handler, operation: declaration.operation },
          metadata,
          options: { priority },
          submitted_at: asString(accepted.submitted_at, now.toISOString()),
        },
        metadata,
        created_at: asString(accepted.submitted_at, now.toISOString()),
        updated_at: asString(accepted.submitted_at, now.toISOString()),
        expires_at: asString(accepted.expires_at, expiresAt.toISOString()),
      }, input, declaration) as OperationReceipt<TResult>;
      return contractSuccess(receipt, response.correlationId);
    },

    get: getReceipt,

    async list<TResult extends JsonValue = JsonValue>(options?: OperationListOptions): Promise<ContractResult<OperationReceipt<TResult>[]>> {
      const limit = boundedInteger(options?.limit, 50, 1, 500);
      const response = await input.graphql.execute<Record<string, JsonValue>>({
        target: input.policy.target,
        document: LIST_DOCUMENT,
        operationName: input.policy.listOperationName,
        variables: { limit },
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
        correlationId: options?.correlationId,
      });
      if (!response.ok) return response;
      const rows = asRecord(response.value.data).graphql_client_async_messages;
      const receipts = (Array.isArray(rows) ? rows : [])
        .map((row) => toReceipt(row, input) as OperationReceipt<TResult>)
        .filter((receipt) => (!options?.states?.length || options.states.includes(receipt.state)))
        .filter((receipt) => (!options?.operationTypes?.length || options.operationTypes.includes(receipt.operationType)))
        .filter((receipt) => options?.includeTerminal !== false || !TERMINAL_STATES.has(receipt.state));
      return contractSuccess(receipts, response.correlationId);
    },

    cancel(operationId, options) {
      return invokeLifecycleAction(operationId, input.policy.cancelOperationName, "cancel_async_operation", options);
    },

    retry(operationId, options?: OperationRetryOptions) {
      return invokeLifecycleAction(operationId, input.policy.retryOperationName, "retry_async_operation", options);
    },

    async subscribe<TResult extends JsonValue = JsonValue, TProgress extends JsonValue = JsonValue>(
      operationId: string,
      listener: (receipt: OperationReceipt<TResult, TProgress>) => void,
      options?: ContractCallOptions,
    ): Promise<ContractResult<RealtimeSubscription<JsonValue>>> {
      const normalizedId = asString(operationId);
      if (!normalizedId) return failure("INVALID_INPUT", "operationId is required.");
      let state: ReturnType<RealtimeSubscription["getState"]> = "connecting";
      let closed = false;
      let lastVersion = "";
      let timer: number | null = null;
      const close = () => {
        if (closed) return;
        closed = true;
        state = "closed";
        if (timer !== null) window.clearTimeout(timer);
        timer = null;
        input.signal.removeEventListener("abort", close);
        options?.signal?.removeEventListener("abort", close);
      };
      const poll = async () => {
        if (closed) return;
        const result = await getReceipt(normalizedId, options);
        if (closed) return;
        if (!result.ok) {
          state = result.error.retryable ? "reconnecting" : "failed";
        } else if (!result.value) {
          state = "failed";
        } else {
          state = "open";
          const version = `${result.value.updatedAt}:${result.value.state}:${result.value.progress?.sequence ?? -1}`;
          if (version !== lastVersion) {
            lastVersion = version;
            listener(result.value as OperationReceipt<TResult, TProgress>);
          }
          if (TERMINAL_STATES.has(result.value.state)) {
            close();
            return;
          }
        }
        timer = window.setTimeout(poll, input.policy.pollFallbackMs);
      };
      input.signal.addEventListener("abort", close, { once: true });
      options?.signal?.addEventListener("abort", close, { once: true });
      void poll();
      return contractSuccess({
        id: `operation:${normalizedId}`,
        close,
        getState: () => state,
      });
    },
  };
}
