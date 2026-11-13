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
  OperationListPage,
  OperationListOptions,
  OperationPriority,
  OperationReceipt,
  OperationRequest,
  OperationResourceReference,
  OperationRetryOptions,
  OperationService,
  OperationState,
  OperationSubmitOptions,
  OperationWatchOptions,
  RealtimeSubscription,
} from "@dotcomrow/shell-contract";
import type { ShellGraphqlTransport } from "./shell-graphql-transport";

type OperationPolicy = {
  target: string;
  realtimeTarget: string;
  submitOperationName: string;
  getOperationName: string;
  listOperationName: string;
  cancelOperationName?: string;
  retryOperationName?: string;
  streamOperationName: string;
  watchOperationsName?: string;
  operations: OperationDeclaration[];
  maxOutstandingOperations: number;
  maxPayloadBytes: number;
  maxResultBytes: number;
  maxWatchItems: number;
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
  auth: {
    getSnapshot(): AuthSnapshot;
    subscribe(listener: (snapshot: AuthSnapshot) => void): () => void;
  };
  graphql: GraphqlService;
  graphqlTransport: ShellGraphqlTransport;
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
query ListPlatformOperations($limit: Int!, $offset: Int!) {
  graphql_client_async_messages(order_by: {updated_at: desc}, limit: $limit, offset: $offset) {
    request_id client_id status request_payload response_payload error_payload metadata
    created_at updated_at completed_at expires_at
    operation_type operation_version priority not_before
    attempt_count max_attempts cancel_requested_at leased_at started_at next_attempt_at
  }
}`;

function watchDocument(operationName: string, filterOperationTypes: boolean): string {
  const variables = filterOperationTypes
    ? "$limit: Int!, $operationTypes: [String!]!"
    : "$limit: Int!";
  const where = filterOperationTypes ? "where: {operation_type: {_in: $operationTypes}}, " : "";
  return `
subscription ${operationName}(${variables}) {
  graphql_client_async_messages(${where}order_by: {updated_at: desc}, limit: $limit) {
    request_id client_id status error_payload metadata
    created_at updated_at completed_at expires_at
    operation_type operation_version priority not_before
    attempt_count max_attempts cancel_requested_at leased_at started_at next_attempt_at
  }
}`;
}

function streamDocument(operationName: string): string {
  return `
subscription ${operationName}($operationId: String!) {
  graphql_client_async_messages(where: {request_id: {_eq: $operationId}}, limit: 1) {
    request_id client_id status request_payload response_payload error_payload metadata
    created_at updated_at completed_at expires_at
    operation_type operation_version priority not_before
    attempt_count max_attempts cancel_requested_at leased_at started_at next_attempt_at
  }
}`;
}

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

function contractKeyList(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.map(contractKey).filter(Boolean))]
    : [];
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
  const resourceKinds = contractKeyList(source.resourceKinds);
  const tags = contractKeyList(source.tags);
  const notification = asRecord(source.terminalNotification);
  const notificationChannels = Array.isArray(notification.channels)
    ? notification.channels.filter((entry): entry is "in-app" | "browser-push" => entry === "in-app" || entry === "browser-push")
    : [];
  const notificationStates = Array.isArray(notification.states)
    ? notification.states.filter((entry): entry is "succeeded" | "failed" | "cancelled" | "expired" | "dead-lettered" => (
      ["succeeded", "failed", "cancelled", "expired", "dead-lettered"].includes(asString(entry))
    ))
    : [];
  const authorization = asRecord(source.authorization);
  const submitAction = asString(authorization.submitAction);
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
    ...(resourceKinds.length ? { resourceKinds } : {}),
    ...(tags.length ? { tags } : {}),
    ...(source.resultRetentionSeconds !== undefined ? {
      resultRetentionSeconds: boundedInteger(source.resultRetentionSeconds, 86_400, 60, 604_800),
    } : {}),
    ...(notificationChannels.length && notificationStates.length ? {
      terminalNotification: { channels: notificationChannels, states: notificationStates },
    } : {}),
    ...(submitAction ? {
      authorization: {
        submitAction,
        ...(asString(authorization.viewAction) ? { viewAction: asString(authorization.viewAction) } : {}),
        ...(asString(authorization.cancelAction) ? { cancelAction: asString(authorization.cancelAction) } : {}),
        ...(asString(authorization.retryAction) ? { retryAction: asString(authorization.retryAction) } : {}),
      },
    } : {}),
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
    ...(graphqlName(source.watchOperationsName) ? { watchOperationsName: graphqlName(source.watchOperationsName) } : {}),
    operations,
    maxOutstandingOperations: boundedInteger(source.maxOutstandingOperations, 25, 1, 10_000),
    maxPayloadBytes: boundedInteger(source.maxPayloadBytes, 64 * 1024, 1024, 2 * 1024 * 1024),
    maxResultBytes: boundedInteger(source.maxResultBytes, 256 * 1024, 1024, 2 * 1024 * 1024),
    maxWatchItems: boundedInteger(source.maxWatchItems, 100, 1, 500),
  };
}

export function shellOperationsSupported(policy: OperationPolicy): boolean {
  return typeof window !== "undefined"
    && policy.target === "platform-graphql"
    && policy.realtimeTarget === policy.target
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

function toResourceReference(value: unknown): OperationResourceReference | undefined {
  const source = asRecord(value);
  const kind = contractKey(source.kind);
  const id = asString(source.id);
  if (!kind || !id) return undefined;
  const attributes = asRecord(source.attributes);
  return {
    kind,
    id,
    ...(asString(source.displayName) ? { displayName: asString(source.displayName) } : {}),
    ...(asString(source.uri) ? { uri: asString(source.uri) } : {}),
    ...(asString(source.version) ? { version: asString(source.version) } : {}),
    ...(Object.keys(attributes).length ? { attributes: attributes as JsonObject } : {}),
  };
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
  const resource = toResourceReference(metadata.resource ?? requestEnvelope.resource);
  const children = asRecord(metadata.children);
  const warnings = Array.isArray(metadata.warnings)
    ? metadata.warnings.map((value) => asRecord(value)).flatMap((warning) => (
      asString(warning.code) && asString(warning.message)
        ? [{
          code: asString(warning.code),
          message: asString(warning.message),
          ...(Object.keys(asRecord(warning.details)).length ? { details: asRecord(warning.details) as JsonObject } : {}),
        }]
        : []
    ))
    : [];
  const links = Array.isArray(metadata.links)
    ? metadata.links.map((value) => asRecord(value)).flatMap((link) => (
      asString(link.rel) && asString(link.href)
        ? [{
          rel: asString(link.rel),
          href: asString(link.href),
          ...(asString(link.label) ? { label: asString(link.label) } : {}),
        }]
        : []
    ))
    : [];
  const availableActions = Array.isArray(metadata.available_actions)
    ? [...new Set(metadata.available_actions.filter((action): action is "cancel" | "retry" => action === "cancel" || action === "retry"))]
    : [];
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
        ...(asString(progressPayload.phase) ? { phase: asString(progressPayload.phase) } : {}),
        ...(typeof progressPayload.current === "number" ? { current: progressPayload.current } : {}),
        ...(typeof progressPayload.total === "number" ? { total: progressPayload.total } : {}),
        ...(asString(progressPayload.unit) ? { unit: asString(progressPayload.unit) } : {}),
        ...(asString(progressPayload.message) ? { message: asString(progressPayload.message) } : {}),
        ...(progressPayload.payload !== undefined ? { payload: progressPayload.payload as JsonValue } : {}),
        updatedAt: asString(progressPayload.updated_at, asString(row.updated_at, new Date().toISOString())),
      },
    } : {}),
    ...(row.response_payload !== null && row.response_payload !== undefined ? { result: row.response_payload as JsonValue } : {}),
    ...(asString(metadata.result_expires_at) ? { resultExpiresAt: asString(metadata.result_expires_at) } : {}),
    ...(Object.keys(errorPayload).length > 0 ? {
      error: {
        code: normalizeErrorCode(errorPayload.code),
        message: asString(errorPayload.message, asString(errorPayload.error, "Operation failed.")),
        retryable: errorPayload.retryable === true,
        details: errorPayload as JsonObject,
      },
    } : {}),
    ...(warnings.length ? { warnings } : {}),
    ...(links.length ? { links } : {}),
    ...(availableActions.length ? { availableActions } : {}),
    ...(asString(metadata.correlation_id, asString(requestEnvelope.correlation_id)) ? {
      correlationId: asString(metadata.correlation_id, asString(requestEnvelope.correlation_id)),
    } : {}),
    ...(asString(metadata.causation_id, asString(requestEnvelope.causation_id)) ? {
      causationId: asString(metadata.causation_id, asString(requestEnvelope.causation_id)),
    } : {}),
    ...(asString(metadata.parent_operation_id, asString(requestEnvelope.parent_operation_id)) ? {
      parentOperationId: asString(metadata.parent_operation_id, asString(requestEnvelope.parent_operation_id)),
    } : {}),
    ...(asString(metadata.root_operation_id) ? { rootOperationId: asString(metadata.root_operation_id) } : {}),
    ...(resource ? { resource } : {}),
    ...(asInteger(children.total, -1) >= 0 ? {
      children: {
        total: Math.max(0, asInteger(children.total, 0)),
        active: Math.max(0, asInteger(children.active, 0)),
        succeeded: Math.max(0, asInteger(children.succeeded, 0)),
        failed: Math.max(0, asInteger(children.failed, 0)),
        cancelled: Math.max(0, asInteger(children.cancelled, 0)),
      },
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

function cursorOffset(cursor: string | undefined): number {
  const match = /^operations:(\d+)$/.exec(asString(cursor));
  return match ? boundedInteger(match[1], 0, 0, 1_000_000) : 0;
}

function receiptMatches(receipt: OperationReceipt, options?: OperationListOptions): boolean {
  return (!options?.states?.length || options.states.includes(receipt.state))
    && (!options?.operationTypes?.length || options.operationTypes.includes(receipt.operationType))
    && (options?.includeTerminal !== false || !TERMINAL_STATES.has(receipt.state))
    && (!options?.resourceKinds?.length || Boolean(receipt.resource && options.resourceKinds.includes(receipt.resource.kind)))
    && (!options?.resourceIds?.length || Boolean(receipt.resource && options.resourceIds.includes(receipt.resource.id)));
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

  const listPageReceipts = async <TResult extends JsonValue = JsonValue>(
    options?: OperationListOptions,
  ): Promise<ContractResult<OperationListPage<TResult>>> => {
    const limit = boundedInteger(options?.limit, 50, 1, 500);
    const offset = cursorOffset(options?.cursor);
    const response = await input.graphql.execute<Record<string, JsonValue>>({
      target: input.policy.target,
      document: LIST_DOCUMENT,
      operationName: input.policy.listOperationName,
      variables: { limit: limit + 1, offset },
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
      correlationId: options?.correlationId,
    });
    if (!response.ok) return response;
    const rowsValue = asRecord(response.value.data).graphql_client_async_messages;
    const rows = Array.isArray(rowsValue) ? rowsValue : [];
    const hasMore = rows.length > limit;
    const consumedRows = rows.slice(0, limit);
    const items = consumedRows
      .map((row) => toReceipt(row, input) as OperationReceipt<TResult>)
      .filter((receipt) => receiptMatches(receipt, options));
    return contractSuccess({
      items,
      hasMore,
      ...(hasMore ? { nextCursor: `operations:${offset + consumedRows.length}` } : {}),
    }, response.correlationId);
  };

  const watchReceipts = async <TResult extends JsonValue = JsonValue, TProgress extends JsonValue = JsonValue>(
    listener: (receipt: OperationReceipt<TResult, TProgress>) => void,
    options?: OperationWatchOptions,
  ): Promise<ContractResult<RealtimeSubscription<JsonValue>>> => {
    const ownerSnapshot = input.auth.getSnapshot();
    if (ownerSnapshot.status !== "authenticated" || !ownerSnapshot.subject) {
      return failure("AUTHENTICATION_REQUIRED", "Authentication is required to watch durable work.");
    }
    const operationName = input.policy.watchOperationsName;
    if (!operationName) {
      return failure("CAPABILITY_UNAVAILABLE", "A durable-operation watch subscription is not declared by the module manifest.");
    }
    let state: ReturnType<RealtimeSubscription["getState"]> = "connecting";
    let closed = false;
    let initialized = false;
    let shared: RealtimeSubscription<JsonValue> | null = null;
    let unsubscribeAuth: (() => void) | null = null;
    const versions = new Map<string, string>();
    const subscriptionId = `operations:${crypto.randomUUID()}`;
    const limit = Math.min(
      input.policy.maxWatchItems,
      boundedInteger(options?.limit, 50, 1, 500),
    );
    const operationTypes = options?.operationTypes
      ?.map((entry) => asString(entry))
      .filter(Boolean) ?? [];

    const emitReceipt = (receipt: OperationReceipt<TResult, TProgress>, silent = false) => {
      if (!receiptMatches(receipt, options)) return;
      const version = `${receipt.updatedAt}:${receipt.state}:${receipt.progress?.sequence ?? -1}`;
      if (versions.get(receipt.operationId) === version) return;
      versions.set(receipt.operationId, version);
      while (versions.size > input.policy.maxWatchItems * 4) {
        const oldest = versions.keys().next().value;
        if (typeof oldest !== "string") break;
        versions.delete(oldest);
      }
      if (silent) return;
      try {
        listener(receipt);
      } catch {
        // Module listeners cannot break shell-owned watch lifecycle handling.
      }
    };
    const close = () => {
      if (closed) return;
      closed = true;
      state = "closed";
      void shared?.close("Operation watch closed");
      shared = null;
      unsubscribeAuth?.();
      unsubscribeAuth = null;
      input.signal.removeEventListener("abort", close);
      options?.signal?.removeEventListener("abort", close);
    };
    input.signal.addEventListener("abort", close, { once: true });
    const stopAuthSubscription = input.auth.subscribe((snapshot) => {
      if (snapshot.status !== "authenticated" || snapshot.subject !== ownerSnapshot.subject) close();
    });
    if (closed) stopAuthSubscription();
    else unsubscribeAuth = stopAuthSubscription;
    if (options?.signal?.aborted) close();
    else options?.signal?.addEventListener("abort", close, { once: true });
    if (!closed) {
      const result = await input.graphqlTransport.subscribe<JsonValue>({
        target: input.policy.realtimeTarget,
        document: watchDocument(operationName, operationTypes.length > 0),
        operationName,
        variables: { limit, ...(operationTypes.length > 0 ? { operationTypes } : {}) },
        signal: options?.signal ?? input.signal,
        maxPayloadBytes: input.policy.maxResultBytes,
        onData: (message) => {
          const payload = asRecord(message);
          if (Array.isArray(payload.errors) && payload.errors.length > 0) {
            state = "failed";
            return;
          }
          const rows = asRecord(payload.data).graphql_client_async_messages;
          if (!Array.isArray(rows)) return;
          const silent = !initialized && options?.emitInitial === false;
          rows.map((row) => toReceipt(row, input) as OperationReceipt<TResult, TProgress>)
            .forEach((receipt) => emitReceipt(receipt, silent));
          initialized = true;
        },
        onError: (error) => {
          state = error.retryable ? "reconnecting" : "failed";
        },
        onStateChange: (next) => {
          if (!closed) state = next;
        },
      });
      if (!result.ok) {
        close();
        return result;
      }
      shared = result.value;
      if (closed) void shared.close("Operation watch closed");
    }
    return contractSuccess({ id: subscriptionId, close, getState: () => state });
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
      if (request.resource) {
        const resource = toResourceReference(request.resource);
        if (!resource) return failure("INVALID_INPUT", "Operation resource requires a valid kind and id.");
        if (!declaration.resourceKinds?.includes(resource.kind)) {
          return failure("AUTHORIZATION_DENIED", `Resource kind ${resource.kind} is not declared for ${request.type}.`);
        }
      }
      if (request.notification) {
        const allowedNotification = declaration.terminalNotification;
        const requestedChannels = request.notification.channels ?? [];
        const requestedStates = request.notification.states ?? [];
        if (!allowedNotification
          || requestedChannels.some((channel) => !allowedNotification.channels.includes(channel))
          || requestedStates.some((state) => !allowedNotification.states.includes(state))) {
          return failure("AUTHORIZATION_DENIED", "Requested operation notifications exceed the manifest policy.");
        }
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
        ...(asString(request.causationId) ? { causation_id: asString(request.causationId) } : {}),
        ...(asString(request.parentOperationId) ? { parent_operation_id: asString(request.parentOperationId) } : {}),
        ...(request.resource ? { resource: request.resource } : {}),
        ...(request.notification ? { notification: request.notification } : {}),
        ...(declaration.resultRetentionSeconds ? {
          result_retention_seconds: declaration.resultRetentionSeconds,
        } : {}),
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
          ...(request.resource ? { resource: request.resource } : {}),
          ...(asString(request.causationId) ? { causation_id: asString(request.causationId) } : {}),
          ...(asString(request.parentOperationId) ? { parent_operation_id: asString(request.parentOperationId) } : {}),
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
      const result = await listPageReceipts<TResult>(options);
      return result.ok ? contractSuccess(result.value.items, result.correlationId) : result;
    },

    listPage: listPageReceipts,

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
      const ownerSnapshot = input.auth.getSnapshot();
      if (ownerSnapshot.status !== "authenticated" || !ownerSnapshot.subject) {
        return failure("AUTHENTICATION_REQUIRED", "Authentication is required to subscribe to durable work.");
      }
      let state: ReturnType<RealtimeSubscription["getState"]> = "connecting";
      let closed = false;
      let lastVersion = "";
      let shared: RealtimeSubscription<JsonValue> | null = null;
      let unsubscribeAuth: (() => void) | null = null;
      const subscriptionId = `operation:${normalizedId}`;
      const emitReceipt = (receipt: OperationReceipt<TResult, TProgress>) => {
        const version = `${receipt.updatedAt}:${receipt.state}:${receipt.progress?.sequence ?? -1}`;
        if (version !== lastVersion) {
          lastVersion = version;
          try {
            listener(receipt);
          } catch {
            // A module listener must not break shell-owned subscription lifecycle handling.
          }
        }
        if (TERMINAL_STATES.has(receipt.state)) close();
      };
      const close = () => {
        if (closed) return;
        closed = true;
        state = "closed";
        void shared?.close("Operation subscription closed");
        shared = null;
        unsubscribeAuth?.();
        unsubscribeAuth = null;
        input.signal.removeEventListener("abort", close);
        options?.signal?.removeEventListener("abort", close);
      };

      input.signal.addEventListener("abort", close, { once: true });
      const stopAuthSubscription = input.auth.subscribe((snapshot) => {
        if (snapshot.status !== "authenticated" || snapshot.subject !== ownerSnapshot.subject) close();
      });
      if (closed) stopAuthSubscription();
      else unsubscribeAuth = stopAuthSubscription;
      if (options?.signal?.aborted) close();
      else options?.signal?.addEventListener("abort", close, { once: true });
      if (!closed) {
        const result = await input.graphqlTransport.subscribe<JsonValue>({
          target: input.policy.realtimeTarget,
          document: streamDocument(input.policy.streamOperationName),
          operationName: input.policy.streamOperationName,
          variables: { operationId: normalizedId },
          signal: options?.signal ?? input.signal,
          maxPayloadBytes: input.policy.maxResultBytes,
          onData: (message) => {
            const payload = asRecord(message);
            if (Array.isArray(payload.errors) && payload.errors.length > 0) {
              state = "failed";
              return;
            }
            const rows = asRecord(payload.data).graphql_client_async_messages;
            if (Array.isArray(rows) && rows.length > 0) {
              emitReceipt(toReceipt(rows[0], input) as OperationReceipt<TResult, TProgress>);
            }
          },
          onError: (error) => {
            state = error.retryable ? "reconnecting" : "failed";
          },
          onStateChange: (next) => {
            if (!closed) state = next;
          },
        });
        if (!result.ok) {
          close();
          return result;
        }
        shared = result.value;
        if (closed) void shared.close("Operation subscription closed");
      }
      return contractSuccess({
        id: subscriptionId,
        close,
        getState: () => state,
      });
    },

    watch: watchReceipts,
  };
}
