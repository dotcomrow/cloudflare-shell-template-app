"use client";

import {
  contractFailure,
  contractSuccess,
  isJsonValue,
} from "@dotcomrow/shell-contract";
import type {
  AuthSnapshot,
  ContractError,
  ContractErrorCode,
  ContractResult,
  JsonObject,
  JsonValue,
  ShellServices,
  SyncOperation,
  SyncReceipt,
  SyncRetryPolicy,
  SyncState,
} from "@dotcomrow/shell-contract";

const DATABASE_NAME = "suncoast-shell-sync-v1";
const DATABASE_VERSION = 1;
const STORE_NAME = "operations";
const SYNC_TAG_PREFIX = "suncoast-shell-sync:";
const WORKER_FLUSH_MESSAGE = "suncoast-shell-sync:flush";
const CHANNEL_NAME = "suncoast-shell-sync-v1";
const DEFAULT_MAX_QUEUED_OPERATIONS = 100;
const DEFAULT_MAX_PAYLOAD_BYTES = 256 * 1024;
const DEFAULT_MAX_RESULT_BYTES = 64 * 1024;
const LEASE_DURATION_MS = 45_000;
const TERMINAL_STATES = new Set<SyncState>(["succeeded", "cancelled"]);
const DEFAULT_RETRY: SyncRetryPolicy = {
  maxAttempts: 5,
  initialDelayMs: 1_000,
  maxDelayMs: 60_000,
  backoffMultiplier: 2,
  retryableCodes: ["NETWORK_UNAVAILABLE", "RATE_LIMITED", "SERVICE_UNAVAILABLE", "TIMEOUT"],
};

export interface ShellSyncCapabilityPolicy {
  allowedOperationTypes: string[];
  operations: Record<string, {
    version: string;
    safety: "read" | "idempotent-write" | "destructive";
    executionKinds: Array<"http" | "graphql">;
    targets: string[];
    httpMethods: Array<"GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE">;
    httpPaths: string[];
    graphqlOperationNames: string[];
    automaticReplay: boolean;
    requiresForeground: boolean;
    requiresConfirmation: boolean;
  }>;
  maxQueuedOperations: number;
  maxPayloadBytes: number;
  maxResultBytes: number;
}

export interface CreateShellSyncServiceInput {
  signal: AbortSignal;
  app: {
    appId: string;
    siteKey: string;
    releaseChannel: string;
  };
  moduleKey: string;
  policy: ShellSyncCapabilityPolicy;
  auth: Pick<ShellServices["auth"], "getSnapshot" | "subscribe">;
  http: ShellServices["http"];
  graphql: ShellServices["graphql"];
  telemetry: ShellServices["telemetry"];
}

interface QueueRecord {
  schemaVersion: 1;
  scopeKey: string;
  scopeDeduplication?: string;
  operation: SyncOperation;
  receipt: SyncReceipt;
  leaseOwner?: string;
  leaseExpiresAt?: string;
}

interface SyncBroadcastMessage {
  type: "receipt";
  receipt: SyncReceipt;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function numberInRange(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(maximum, Math.max(minimum, Math.floor(value)))
    : fallback;
}

export function parseShellSyncCapabilityPolicy(value: unknown): ShellSyncCapabilityPolicy {
  const configuration = asRecord(value);
  const declaredOperations = Array.isArray(configuration.operations)
    ? configuration.operations.map(asRecord)
    : [];
  const operationTypes = declaredOperations.length > 0
    ? declaredOperations.map((operation) => operation.type)
    : Array.isArray(configuration.queuedOperationTypes)
      ? configuration.queuedOperationTypes
      : Array.isArray(configuration.allowedOperationTypes)
        ? configuration.allowedOperationTypes
        : [];
  return {
    allowedOperationTypes: Array.from(new Set(operationTypes
      .filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim()))
      .map((entry) => entry.trim())))
      .sort(),
    operations: Object.fromEntries(declaredOperations
      .filter((operation) => typeof operation.type === "string" && Boolean(operation.type.trim()))
      .map((operation) => [operation.type as string, {
        version: typeof operation.version === "string" ? operation.version : "",
        safety: operation.safety === "idempotent-write" || operation.safety === "destructive"
          ? operation.safety
          : "read",
        executionKinds: Array.isArray(operation.executionKinds)
          ? operation.executionKinds.filter((kind): kind is "http" | "graphql" => kind === "http" || kind === "graphql")
          : [],
        targets: Array.isArray(operation.targets)
          ? operation.targets.filter((target): target is string => typeof target === "string" && Boolean(target.trim()))
          : [],
        httpMethods: Array.isArray(operation.httpMethods)
          ? operation.httpMethods.filter((method): method is "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" =>
            ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(String(method)))
          : [],
        httpPaths: Array.isArray(operation.httpPaths)
          ? operation.httpPaths.filter((path): path is string => typeof path === "string" && path.startsWith("/"))
          : [],
        graphqlOperationNames: Array.isArray(operation.graphqlOperationNames)
          ? operation.graphqlOperationNames.filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
          : [],
        automaticReplay: operation.automaticReplay === true,
        requiresForeground: operation.requiresForeground === true,
        requiresConfirmation: operation.requiresConfirmation === true,
      }])),
    maxQueuedOperations: numberInRange(
      configuration.maxQueuedOperations,
      DEFAULT_MAX_QUEUED_OPERATIONS,
      1,
      1_000,
    ),
    maxPayloadBytes: numberInRange(
      configuration.maxPayloadBytes,
      DEFAULT_MAX_PAYLOAD_BYTES,
      1_024,
      2 * 1024 * 1024,
    ),
    maxResultBytes: numberInRange(
      configuration.maxResultBytes,
      DEFAULT_MAX_RESULT_BYTES,
      1_024,
      512 * 1024,
    ),
  };
}

export function shellSyncSupported(): boolean {
  return typeof window !== "undefined" && "indexedDB" in window;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error ?? new Error("IndexedDB request failed.")), { once: true });
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve(), { once: true });
    transaction.addEventListener("abort", () => reject(transaction.error ?? new Error("IndexedDB transaction aborted.")), { once: true });
    transaction.addEventListener("error", () => reject(transaction.error ?? new Error("IndexedDB transaction failed.")), { once: true });
  });
}

let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.addEventListener("upgradeneeded", () => {
      const database = request.result;
      const store = database.objectStoreNames.contains(STORE_NAME)
        ? request.transaction?.objectStore(STORE_NAME)
        : database.createObjectStore(STORE_NAME, { keyPath: "receipt.operationId" });
      if (!store) throw new Error("Unable to create the synchronization queue store.");
      if (!store.indexNames.contains("scopeKey")) store.createIndex("scopeKey", "scopeKey", { unique: false });
      if (!store.indexNames.contains("scopeDeduplication")) {
        store.createIndex("scopeDeduplication", "scopeDeduplication", { unique: false });
      }
    });
    request.addEventListener("success", () => {
      const database = request.result;
      database.addEventListener("versionchange", () => {
        database.close();
        databasePromise = null;
      });
      resolve(database);
    }, { once: true });
    request.addEventListener("error", () => {
      databasePromise = null;
      reject(request.error ?? new Error("Unable to open the synchronization queue."));
    }, { once: true });
  });
  return databasePromise;
}

async function readAllRecords(mode: IDBTransactionMode = "readonly"): Promise<{
  records: QueueRecord[];
  store: IDBObjectStore;
  transaction: IDBTransaction;
}> {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, mode);
  const store = transaction.objectStore(STORE_NAME);
  const records = await requestResult(store.getAll()) as QueueRecord[];
  return { records, store, transaction };
}

function isoNow(): string {
  return new Date().toISOString();
}

function operationId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `sync-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function encodedScope(parts: string[]): string {
  return parts.map((part) => encodeURIComponent(part || "default")).join(":");
}

function ownerFor(input: CreateShellSyncServiceInput, snapshot: AuthSnapshot): SyncReceipt["owner"] {
  return {
    appId: input.app.appId,
    siteKey: input.app.siteKey,
    releaseChannel: input.app.releaseChannel,
    moduleKey: input.moduleKey,
    subject: snapshot.subject ?? "anonymous",
  };
}

function scopeFor(owner: SyncReceipt["owner"]): string {
  return encodedScope([
    owner.appId,
    owner.siteKey,
    owner.releaseChannel,
    owner.moduleKey,
    owner.subject,
  ]);
}

function jsonSize(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function retryPolicy(operation: SyncOperation): SyncRetryPolicy {
  const configured = operation.retry;
  return {
    maxAttempts: numberInRange(configured?.maxAttempts, DEFAULT_RETRY.maxAttempts, 1, 20),
    initialDelayMs: numberInRange(configured?.initialDelayMs, DEFAULT_RETRY.initialDelayMs, 100, 60_000),
    maxDelayMs: numberInRange(configured?.maxDelayMs, DEFAULT_RETRY.maxDelayMs, 1_000, 24 * 60 * 60 * 1_000),
    backoffMultiplier: typeof configured?.backoffMultiplier === "number" && Number.isFinite(configured.backoffMultiplier)
      ? Math.min(10, Math.max(1, configured.backoffMultiplier))
      : DEFAULT_RETRY.backoffMultiplier,
    retryableCodes: configured?.retryableCodes?.length
      ? [...configured.retryableCodes]
      : [...(DEFAULT_RETRY.retryableCodes ?? [])],
  };
}

function retryDelay(operation: SyncOperation, attemptCount: number): number {
  const policy = retryPolicy(operation);
  const exponential = policy.initialDelayMs * policy.backoffMultiplier ** Math.max(0, attemptCount - 1);
  return Math.min(policy.maxDelayMs, Math.round(exponential));
}

function failure<T>(code: ContractErrorCode, message: string, retryable = false, details?: JsonObject): ContractResult<T> {
  return contractFailure({ code, message, retryable, ...(details ? { details } : {}) });
}

function validateOperation(
  operation: SyncOperation,
  policy: ShellSyncCapabilityPolicy,
): ContractResult<void> {
  if (!operation.type.trim() || !operation.version.trim()) {
    return failure("INVALID_INPUT", "Synchronization operations require non-empty type and version fields.");
  }
  if (!policy.allowedOperationTypes.includes(operation.type)) {
    return failure("AUTHORIZATION_DENIED", `Synchronization operation '${operation.type}' is not declared by this module.`);
  }
  const declaration = policy.operations[operation.type];
  if (!declaration) {
    return failure("AUTHORIZATION_DENIED", `Synchronization operation '${operation.type}' does not have a complete replay policy declaration.`);
  }
  if (operation.version !== declaration.version
    || operation.safety !== declaration.safety
    || operation.requiresForeground !== declaration.requiresForeground
    || operation.requiresConfirmation !== declaration.requiresConfirmation
    || !declaration.executionKinds.includes(operation.execution.kind)
    || !declaration.targets.includes(operation.execution.request.target)) {
    return failure("AUTHORIZATION_DENIED", `Synchronization operation '${operation.type}' does not match its published replay policy.`);
  }
  if (!declaration.automaticReplay && !operation.requiresForeground) {
    return failure("AUTHORIZATION_DENIED", `Synchronization operation '${operation.type}' disables automatic replay and must require foreground execution.`);
  }
  if (!isJsonValue(operation.payload) || !isJsonValue(operation.execution)) {
    return failure("INVALID_INPUT", "Synchronization payload and execution descriptors must be JSON serializable.");
  }
  if (jsonSize({ payload: operation.payload, execution: operation.execution }) > policy.maxPayloadBytes) {
    return failure("QUOTA_EXCEEDED", `Synchronization operation exceeds the ${policy.maxPayloadBytes}-byte payload limit.`);
  }
  const expiresAt = operation.expiresAt ? Date.parse(operation.expiresAt) : Number.NaN;
  if (operation.expiresAt && (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) {
    return failure("INVALID_INPUT", "Synchronization operation expiration must be a future ISO timestamp.");
  }
  const notBefore = operation.notBefore ? Date.parse(operation.notBefore) : Number.NaN;
  if (operation.notBefore && !Number.isFinite(notBefore)) {
    return failure("INVALID_INPUT", "Synchronization notBefore must be an ISO timestamp.");
  }
  if (operation.safety === "idempotent-write" && !operation.idempotencyKey.trim()) {
    return failure("INVALID_INPUT", "Idempotent writes require a non-empty idempotency key.");
  }
  if (operation.safety === "destructive" && (!operation.requiresForeground || !operation.requiresConfirmation)) {
    return failure("INVALID_INPUT", "Destructive operations must require foreground execution and confirmation.");
  }
  const execution = operation.execution;
  if (execution.kind === "http") {
    const method = execution.request.method ?? "GET";
    if (!execution.request.target.trim() || !execution.request.path.trim()) {
      return failure("INVALID_INPUT", "Queued HTTP requests require a named target and path.");
    }
    if (!declaration.httpMethods.includes(method) || !declaration.httpPaths.includes(execution.request.path)) {
      return failure("AUTHORIZATION_DENIED", `Queued HTTP request does not match the declared method and path for '${operation.type}'.`);
    }
    const unsafeHeader = Object.keys(execution.request.headers ?? {}).find((name) =>
      /authorization|cookie|token|api[-_]?key|secret/i.test(name));
    if (unsafeHeader) {
      return failure("AUTHORIZATION_DENIED", `Queued requests cannot persist the '${unsafeHeader}' credential header.`);
    }
    if (operation.safety === "read" && method !== "GET" && method !== "HEAD") {
      return failure("INVALID_INPUT", "Read synchronization operations may use only GET or HEAD.");
    }
    if (operation.safety !== "read" && (method === "GET" || method === "HEAD")) {
      return failure("INVALID_INPUT", "Write synchronization operations must use POST, PUT, PATCH, or DELETE.");
    }
  } else {
    if (!execution.request.target.trim() || !execution.request.document.trim()) {
      return failure("INVALID_INPUT", "Queued GraphQL requests require a named target and document.");
    }
    const document = execution.request.document.replace(/#[^\n\r]*/g, "").trim().toLowerCase();
    const isMutation = document.startsWith("mutation");
    if (operation.safety === "read" && isMutation) {
      return failure("INVALID_INPUT", "Read synchronization operations cannot execute GraphQL mutations.");
    }
    if (operation.safety !== "read" && !isMutation) {
      return failure("INVALID_INPUT", "Write synchronization operations require an explicit GraphQL mutation.");
    }
    if (!execution.request.operationName
      || !declaration.graphqlOperationNames.includes(execution.request.operationName)) {
      return failure("AUTHORIZATION_DENIED", `Queued GraphQL request does not match a declared operation name for '${operation.type}'.`);
    }
  }
  return contractSuccess(undefined);
}

function publicReceipt(record: QueueRecord): SyncReceipt {
  return structuredClone(record.receipt);
}

function isDue(record: QueueRecord, now: number, foreground: boolean, selected?: Set<string>): boolean {
  if (selected && !selected.has(record.receipt.operationId)) return false;
  if (record.receipt.state !== "queued") return false;
  if (record.operation.requiresForeground && !foreground) return false;
  if (record.operation.safety === "destructive" && !foreground) return false;
  if (record.operation.notBefore && Date.parse(record.operation.notBefore) > now) return false;
  if (record.receipt.nextAttemptAt && Date.parse(record.receipt.nextAttemptAt) > now) return false;
  if (record.leaseExpiresAt && Date.parse(record.leaseExpiresAt) > now) return false;
  return true;
}

function asContractError(error: unknown): ContractError {
  if (error && typeof error === "object" && "code" in error && "message" in error) {
    const source = error as ContractError;
    return {
      code: source.code,
      message: source.message,
      retryable: source.retryable === true,
      ...(source.correlationId ? { correlationId: source.correlationId } : {}),
      ...(source.retryAfterMs !== undefined ? { retryAfterMs: source.retryAfterMs } : {}),
      ...(source.details ? { details: source.details } : {}),
    };
  }
  return { code: "UNKNOWN", message: error instanceof Error ? error.message : String(error), retryable: false };
}

function boundedResult(value: JsonValue, maximumBytes: number): JsonValue {
  if (jsonSize(value) <= maximumBytes) return value;
  return { truncated: true, sizeBytes: jsonSize(value), maximumBytes };
}

async function requestBackgroundWake(scopeKey: string): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const sync = (registration as ServiceWorkerRegistration & {
      sync?: { register(tag: string): Promise<void> };
    }).sync;
    if (sync) await sync.register(`${SYNC_TAG_PREFIX}${scopeKey}`);
  } catch {
    // Online/startup replay remains the required fallback.
  }
}

export function createShellSyncService(input: CreateShellSyncServiceInput): ShellServices["sync"] {
  const listeners = new Set<(receipt: SyncReceipt) => void>();
  const workerId = operationId();
  let activeOwner = ownerFor(input, input.auth.getSnapshot());
  let activeScope = scopeFor(activeOwner);
  let flushPromise: Promise<ContractResult<SyncReceipt[]>> | null = null;
  let retryTimer: number | null = null;
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

  const scheduleRetryAt = (timestamp: string | undefined) => {
    if (!timestamp) return;
    const delay = Math.max(0, Date.parse(timestamp) - Date.now());
    if (!Number.isFinite(delay)) return;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      void flush(false);
    }, Math.min(delay, 2_147_000_000));
  };

  const emit = (receipt: SyncReceipt, broadcast = true) => {
    listeners.forEach((listener) => listener(structuredClone(receipt)));
    if (broadcast) channel?.postMessage({ type: "receipt", receipt } satisfies SyncBroadcastMessage);
  };

  channel?.addEventListener("message", (event: MessageEvent<SyncBroadcastMessage>) => {
    if (event.data?.type === "receipt" && scopeFor(event.data.receipt.owner) === activeScope) {
      emit(event.data.receipt, false);
    }
  });

  const loadRecord = async (id: string): Promise<QueueRecord | null> => {
    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, "readonly");
    const value = await requestResult(transaction.objectStore(STORE_NAME).get(id)) as QueueRecord | undefined;
    await transactionDone(transaction);
    return value ?? null;
  };

  const saveRecord = async (record: QueueRecord): Promise<void> => {
    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(record);
    await transactionDone(transaction);
  };

  const saveClaimedRecord = async (record: QueueRecord, leaseOwner: string): Promise<boolean> => {
    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const current = await requestResult(store.get(record.receipt.operationId)) as QueueRecord | undefined;
    if (!current || current.scopeKey !== record.scopeKey || current.leaseOwner !== leaseOwner) {
      await transactionDone(transaction);
      return false;
    }
    store.put(record);
    await transactionDone(transaction);
    return true;
  };

  const removeScope = async (scopeKey: string): Promise<void> => {
    const { records, store, transaction } = await readAllRecords("readwrite");
    records.filter((record) => record.scopeKey === scopeKey).forEach((record) => store.delete(record.receipt.operationId));
    await transactionDone(transaction);
  };

  const claimNext = async (foreground: boolean, selected?: Set<string>): Promise<QueueRecord | null> => {
    const { records, store, transaction } = await readAllRecords("readwrite");
    const now = Date.now();
    const record = records
      .filter((candidate) => candidate.scopeKey === activeScope && isDue(candidate, now, foreground, selected))
      .sort((left, right) => left.receipt.submittedAt.localeCompare(right.receipt.submittedAt))[0];
    if (!record) {
      await transactionDone(transaction);
      return null;
    }
    const timestamp = isoNow();
    record.leaseOwner = workerId;
    record.leaseExpiresAt = new Date(now + LEASE_DURATION_MS).toISOString();
    record.receipt = {
      ...record.receipt,
      state: "running",
      attemptCount: record.receipt.attemptCount + 1,
      startedAt: timestamp,
      updatedAt: timestamp,
      nextAttemptAt: undefined,
      error: undefined,
    };
    store.put(record);
    await transactionDone(transaction);
    emit(record.receipt);
    return record;
  };

  const execute = async (record: QueueRecord): Promise<ContractResult<JsonValue>> => {
    const operation = record.operation;
    if (operation.execution.kind === "http") {
      const request = operation.execution.request;
      const result = await input.http.request<JsonValue>({
        ...request,
        ...(operation.idempotencyKey ? { idempotencyKey: operation.idempotencyKey } : {}),
      });
      if (!result.ok) return result;
      return contractSuccess({
        status: result.value.status,
        data: result.value.data,
        receivedAt: result.value.receivedAt,
      }, result.correlationId);
    }
    const request = operation.execution.request;
    const result = await input.graphql.execute<JsonValue>({
      ...request,
      ...(operation.idempotencyKey ? { idempotencyKey: operation.idempotencyKey } : {}),
    });
    if (!result.ok) return result;
    return contractSuccess(result.value as unknown as JsonValue, result.correlationId);
  };

  const completeAttempt = async (record: QueueRecord, result: ContractResult<JsonValue>): Promise<SyncReceipt> => {
    const now = Date.now();
    const timestamp = new Date(now).toISOString();
    const leaseOwner = record.leaseOwner;
    delete record.leaseOwner;
    delete record.leaseExpiresAt;
    if (result.ok) {
      record.receipt = {
        ...record.receipt,
        state: "succeeded",
        updatedAt: timestamp,
        completedAt: timestamp,
        result: boundedResult(result.value, input.policy.maxResultBytes),
        error: undefined,
        nextAttemptAt: undefined,
      };
    } else {
      const error = asContractError(result.error);
      const retry = retryPolicy(record.operation);
      const retryable = error.retryable
        && (retry.retryableCodes ?? []).includes(error.code)
        && record.receipt.attemptCount < retry.maxAttempts
        && (!record.operation.expiresAt || Date.parse(record.operation.expiresAt) > now);
      const conflict = error.code === "CONFLICT";
      record.receipt = {
        ...record.receipt,
        state: conflict ? "conflict" : retryable ? "queued" : "failed",
        updatedAt: timestamp,
        ...(retryable ? { nextAttemptAt: new Date(now + (error.retryAfterMs ?? retryDelay(record.operation, record.receipt.attemptCount))).toISOString() } : {}),
        ...(!retryable ? { completedAt: timestamp } : {}),
        error,
      };
    }
    if (!leaseOwner || !await saveClaimedRecord(record, leaseOwner)) {
      return publicReceipt(record);
    }
    emit(record.receipt);
    if (record.receipt.state === "queued") scheduleRetryAt(record.receipt.nextAttemptAt);
    input.telemetry.event("shell.sync.operation_state", {
      operationId: record.receipt.operationId,
      operationType: record.receipt.operationType,
      state: record.receipt.state,
      attemptCount: record.receipt.attemptCount,
    });
    return publicReceipt(record);
  };

  const flush = async (foreground: boolean, selected?: Set<string>): Promise<ContractResult<SyncReceipt[]>> => {
    if (flushPromise) {
      await flushPromise;
      return flush(foreground, selected);
    }
    flushPromise = (async () => {
      const receipts: SyncReceipt[] = [];
      try {
        while (!input.signal.aborted && navigator.onLine !== false) {
          const record = await claimNext(foreground, selected);
          if (!record) break;
          if (record.operation.expiresAt && Date.parse(record.operation.expiresAt) <= Date.now()) {
            receipts.push(await completeAttempt(record, failure("TIMEOUT", "Queued operation expired before execution.")));
            continue;
          }
          receipts.push(await completeAttempt(record, await execute(record)));
        }
        const { records, transaction } = await readAllRecords();
        await transactionDone(transaction);
        const nextAttemptAt = records
          .filter((record) => record.scopeKey === activeScope && record.receipt.state === "queued")
          .map((record) => record.receipt.nextAttemptAt ?? record.operation.notBefore)
          .filter((value): value is string => Boolean(value))
          .sort()[0];
        scheduleRetryAt(nextAttemptAt);
        return contractSuccess(receipts);
      } catch (error) {
        input.telemetry.error(error, { capability: "sync", action: "flush" });
        return failure("SERVICE_UNAVAILABLE", error instanceof Error ? error.message : String(error), true);
      } finally {
        flushPromise = null;
      }
    })();
    return flushPromise;
  };

  const scheduleFlush = (foreground = false) => {
    queueMicrotask(() => void flush(foreground));
  };
  const onOnline = () => scheduleFlush(false);
  const onWorkerMessage = (event: MessageEvent) => {
    const message = asRecord(event.data);
    if (message.type !== WORKER_FLUSH_MESSAGE) return;
    const receipt = asRecord(message.receipt);
    const owner = asRecord(receipt.owner);
    if (typeof receipt.operationId === "string"
      && typeof owner.appId === "string"
      && typeof owner.siteKey === "string"
      && typeof owner.releaseChannel === "string"
      && typeof owner.moduleKey === "string"
      && typeof owner.subject === "string"
      && scopeFor(owner as unknown as SyncReceipt["owner"]) === activeScope) {
      emit(receipt as unknown as SyncReceipt, false);
    }
    scheduleFlush(false);
  };
  window.addEventListener("online", onOnline);
  navigator.serviceWorker?.addEventListener("message", onWorkerMessage);

  const unsubscribeAuth = input.auth.subscribe((snapshot) => {
    const nextOwner = ownerFor(input, snapshot);
    const nextScope = scopeFor(nextOwner);
    if (nextScope === activeScope) return;
    const previousScope = activeScope;
    activeOwner = nextOwner;
    activeScope = nextScope;
    void removeScope(previousScope).catch((error) => {
      input.telemetry.error(error, { capability: "sync", action: "purge_previous_identity" });
    });
    scheduleFlush(false);
  });

  const dispose = () => {
    window.removeEventListener("online", onOnline);
    navigator.serviceWorker?.removeEventListener("message", onWorkerMessage);
    unsubscribeAuth();
    channel?.close();
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    listeners.clear();
  };
  input.signal.addEventListener("abort", dispose, { once: true });
  scheduleFlush(false);

  return {
    async enqueue(operation, options) {
      if (!shellSyncSupported()) return failure("CAPABILITY_UNAVAILABLE", "IndexedDB is unavailable.");
      const validation = validateOperation(operation, input.policy);
      if (!validation.ok) return validation;
      if (operation.requiresConfirmation && options?.confirmed !== true) {
        return failure("AUTHORIZATION_DENIED", "This synchronization operation requires explicit confirmation.");
      }
      if (operation.requiresForeground && document.visibilityState !== "visible") {
        return failure("CAPABILITY_UNAVAILABLE", "This synchronization operation requires a visible foreground application.");
      }
      try {
        const { records, store, transaction } = await readAllRecords("readwrite");
        const scopedActive = records.filter((record) =>
          record.scopeKey === activeScope && !TERMINAL_STATES.has(record.receipt.state));
        if (scopedActive.length >= input.policy.maxQueuedOperations) {
          transaction.abort();
          return failure("QUOTA_EXCEEDED", `Synchronization queue limit of ${input.policy.maxQueuedOperations} reached.`);
        }
        const deduplicationKey = operation.deduplicationKey?.trim();
        if (deduplicationKey) {
          const existing = scopedActive.find((record) =>
            record.scopeDeduplication === `${activeScope}:${deduplicationKey}`);
          if (existing) {
            await transactionDone(transaction);
            return contractSuccess(publicReceipt(existing));
          }
        }
        const submittedAt = isoNow();
        const receipt: SyncReceipt = {
          operationId: operationId(),
          operationType: operation.type,
          operationVersion: operation.version,
          operationSafety: operation.safety,
          requiresForeground: operation.requiresForeground,
          requiresConfirmation: operation.requiresConfirmation,
          state: "queued",
          submittedAt,
          updatedAt: submittedAt,
          attemptCount: 0,
          owner: { ...activeOwner },
          ...(operation.notBefore ? { nextAttemptAt: operation.notBefore } : {}),
        };
        const record: QueueRecord = {
          schemaVersion: 1,
          scopeKey: activeScope,
          ...(deduplicationKey ? { scopeDeduplication: `${activeScope}:${deduplicationKey}` } : {}),
          operation: structuredClone(operation),
          receipt,
        };
        store.add(record);
        await transactionDone(transaction);
        emit(receipt);
        await requestBackgroundWake(activeScope);
        scheduleFlush(operation.requiresForeground && document.visibilityState === "visible");
        return contractSuccess(structuredClone(receipt));
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", error instanceof Error ? error.message : String(error), true);
      }
    },
    async get(id) {
      try {
        const record = await loadRecord(id);
        return contractSuccess(record?.scopeKey === activeScope ? publicReceipt(record) : null);
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", error instanceof Error ? error.message : String(error), true);
      }
    },
    async list(options) {
      try {
        const { records, transaction } = await readAllRecords();
        await transactionDone(transaction);
        const states = options?.states ? new Set(options.states) : null;
        const operationTypes = options?.operationTypes ? new Set(options.operationTypes) : null;
        const limit = numberInRange(options?.limit, 100, 1, 1_000);
        return contractSuccess(records
          .filter((record) => record.scopeKey === activeScope)
          .filter((record) => !states || states.has(record.receipt.state))
          .filter((record) => !operationTypes || operationTypes.has(record.receipt.operationType))
          .sort((left, right) => right.receipt.submittedAt.localeCompare(left.receipt.submittedAt))
          .slice(0, limit)
          .map(publicReceipt));
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", error instanceof Error ? error.message : String(error), true);
      }
    },
    async cancel(id) {
      try {
        const record = await loadRecord(id);
        if (!record || record.scopeKey !== activeScope || record.receipt.state === "running" || TERMINAL_STATES.has(record.receipt.state)) {
          return contractSuccess(false);
        }
        const timestamp = isoNow();
        record.receipt = { ...record.receipt, state: "cancelled", updatedAt: timestamp, completedAt: timestamp };
        delete record.leaseOwner;
        delete record.leaseExpiresAt;
        await saveRecord(record);
        emit(record.receipt);
        return contractSuccess(true);
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", error instanceof Error ? error.message : String(error), true);
      }
    },
    async retry(id, options) {
      try {
        const record = await loadRecord(id);
        if (!record || record.scopeKey !== activeScope) return failure("NOT_FOUND", "Synchronization operation was not found.");
        if (record.receipt.state !== "failed" && record.receipt.state !== "conflict") {
          return failure("CONFLICT", "Only failed or conflicted synchronization operations can be retried.");
        }
        const validation = validateOperation(record.operation, input.policy);
        if (!validation.ok) return validation;
        if (record.operation.requiresConfirmation && options?.confirmed !== true) {
          return failure("AUTHORIZATION_DENIED", "Retrying this synchronization operation requires explicit confirmation.");
        }
        if (record.operation.requiresForeground && document.visibilityState !== "visible") {
          return failure("CAPABILITY_UNAVAILABLE", "Retrying this synchronization operation requires a visible foreground application.");
        }
        record.receipt = {
          ...record.receipt,
          state: "queued",
          updatedAt: isoNow(),
          attemptCount: 0,
          completedAt: undefined,
          nextAttemptAt: undefined,
          result: undefined,
          error: undefined,
        };
        await saveRecord(record);
        emit(record.receipt);
        await requestBackgroundWake(activeScope);
        scheduleFlush(record.operation.requiresForeground);
        return contractSuccess(publicReceipt(record));
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", error instanceof Error ? error.message : String(error), true);
      }
    },
    async flush(options) {
      if (options?.foreground === true && document.visibilityState !== "visible") {
        return failure("CAPABILITY_UNAVAILABLE", "Foreground synchronization requires a visible application.");
      }
      const selected = options?.operationIds?.length ? new Set(options.operationIds) : undefined;
      return flush(options?.foreground === true, selected);
    },
    subscribe(listener) {
      listeners.add(listener);
      const unsubscribe = () => listeners.delete(listener);
      input.signal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
  };
}
