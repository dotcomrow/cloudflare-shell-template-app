"use client";

import {
  contractFailure,
  contractSuccess,
  isJsonValue,
} from "@dotcomrow/shell-contract";
import type {
  ContractCallOptions,
  ContractErrorCode,
  ContractResult,
  JsonValue,
  ShellServices,
  StorageRecord,
  StorageWriteOptions,
} from "@dotcomrow/shell-contract";

const DATABASE_NAME = "suncoast-shell-storage-v1";
const DATABASE_VERSION = 1;
const STORE_NAME = "records";
const LEGACY_PREFIX = "suncoast.contract.v1";

type StorageSensitivity = "public" | "private";

interface StoredEnvelope extends StorageRecord {
  schemaVersion: 1;
  id: string;
  scopeKey: string;
  subject: string;
  sensitivity: StorageSensitivity;
}

interface LegacyStoredEnvelope extends StorageRecord {
  sensitivity?: StorageSensitivity;
}

export interface CreateShellStorageServiceInput {
  signal: AbortSignal;
  scope: {
    appId: string;
    siteKey: string;
    releaseChannel: string;
    moduleKey: string;
    instanceId: string;
  };
  getSubject(): string;
  subscribeSubject(listener: (subject: string) => void): () => void;
}

function failure<T>(code: ContractErrorCode, message: string): ContractResult<T> {
  return contractFailure({ code, message, retryable: false });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function storageError<T>(error: unknown): ContractResult<T> {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "QuotaExceededError") return failure("QUOTA_EXCEEDED", errorMessage(error));
  if (name === "AbortError") return failure("ABORTED", errorMessage(error));
  return failure("UNKNOWN", errorMessage(error));
}

function encoded(parts: string[]): string {
  return parts.map((part) => encodeURIComponent(part || "default")).join(":");
}

function scopeKeyFor(input: CreateShellStorageServiceInput, subject: string): string {
  return encoded([
    LEGACY_PREFIX,
    input.scope.appId,
    input.scope.siteKey,
    input.scope.releaseChannel,
    input.scope.moduleKey,
    input.scope.instanceId,
    subject || "anonymous",
  ]);
}

function recordId(scopeKey: string, key: string): string {
  return `${scopeKey}:${encodeURIComponent(key)}`;
}

function publicRecord<T extends JsonValue>(envelope: StoredEnvelope): StorageRecord<T> {
  return {
    key: envelope.key,
    value: envelope.value as T,
    version: envelope.version,
    createdAt: envelope.createdAt,
    updatedAt: envelope.updatedAt,
    ...(envelope.expiresAt ? { expiresAt: envelope.expiresAt } : {}),
  };
}

function isExpired(record: Pick<StorageRecord, "expiresAt">, now = Date.now()): boolean {
  return Boolean(record.expiresAt && Date.parse(record.expiresAt) <= now);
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
        : database.createObjectStore(STORE_NAME, { keyPath: "id" });
      if (!store) throw new Error("Unable to create the shell storage store.");
      if (!store.indexNames.contains("scopeKey")) store.createIndex("scopeKey", "scopeKey", { unique: false });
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
      reject(request.error ?? new Error("Unable to open shell storage."));
    }, { once: true });
  });
  return databasePromise;
}

export function shellStorageSupported(): boolean {
  return typeof window !== "undefined" && "indexedDB" in window;
}

const legacyImportPromises = new Map<string, Promise<void>>();

function validLegacyRecord(value: unknown, key: string): LegacyStoredEnvelope | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Partial<LegacyStoredEnvelope>;
  if (
    record.key !== key
    || typeof record.version !== "number"
    || typeof record.createdAt !== "string"
    || typeof record.updatedAt !== "string"
    || !isJsonValue(record.value)
  ) return null;
  return record as LegacyStoredEnvelope;
}

async function importLegacyScope(scopeKey: string, subject: string): Promise<void> {
  const existing = legacyImportPromises.get(scopeKey);
  if (existing) return existing;
  const importing = (async () => {
    if (typeof localStorage === "undefined") return;
    const candidates: StoredEnvelope[] = [];
    try {
      const prefix = `${scopeKey}:`;
      for (let index = 0; index < localStorage.length; index += 1) {
        const id = localStorage.key(index);
        if (!id?.startsWith(prefix)) continue;
        const key = decodeURIComponent(id.slice(prefix.length));
        const raw = localStorage.getItem(id);
        if (!raw) continue;
        const legacy = validLegacyRecord(JSON.parse(raw), key);
        if (!legacy || isExpired(legacy)) continue;
        candidates.push({
          schemaVersion: 1,
          id,
          scopeKey,
          subject,
          sensitivity: legacy.sensitivity === "public" ? "public" : "private",
          ...publicRecord(legacy as StoredEnvelope),
        });
      }
    } catch {
      return;
    }
    if (candidates.length === 0) return;

    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    for (const candidate of candidates) {
      const current = await requestResult(store.get(candidate.id)) as StoredEnvelope | undefined;
      if (!current) store.put(candidate);
    }
    await transactionDone(transaction);
  })().catch((error) => {
    legacyImportPromises.delete(scopeKey);
    throw error;
  });
  legacyImportPromises.set(scopeKey, importing);
  return importing;
}

function purgeLegacyPrivateScope(scopeKey: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    const prefix = `${scopeKey}:`;
    const removals: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const id = localStorage.key(index);
      if (!id?.startsWith(prefix)) continue;
      try {
        const parsed = JSON.parse(localStorage.getItem(id) ?? "null") as LegacyStoredEnvelope | null;
        if (parsed?.sensitivity !== "public") removals.push(id);
      } catch {
        removals.push(id);
      }
    }
    removals.forEach((id) => localStorage.removeItem(id));
  } catch {
    // IndexedDB remains authoritative even when legacy browser storage is inaccessible.
  }
}

async function purgePrivateScope(scopeKey: string): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const store = transaction.objectStore(STORE_NAME);
  const records = await requestResult(store.index("scopeKey").getAll(IDBKeyRange.only(scopeKey))) as StoredEnvelope[];
  records.filter((record) => record.sensitivity !== "public").forEach((record) => store.delete(record.id));
  await transactionDone(transaction);
  purgeLegacyPrivateScope(scopeKey);
}

function operationAborted(input: CreateShellStorageServiceInput, options?: ContractCallOptions): boolean {
  return input.signal.aborted || options?.signal?.aborted === true;
}

export function createShellStorageService(input: CreateShellStorageServiceInput): ShellServices["storage"] {
  let activeSubject = input.getSubject() || "anonymous";
  const currentOwner = () => ({
    subject: activeSubject,
    scopeKey: scopeKeyFor(input, activeSubject),
  });
  const ensureReady = async (owner: ReturnType<typeof currentOwner>) => {
    if (!shellStorageSupported()) throw new DOMException("IndexedDB is unavailable.", "NotSupportedError");
    await importLegacyScope(owner.scopeKey, owner.subject);
  };
  const unsubscribeSubject = input.subscribeSubject((nextSubjectValue) => {
    const nextSubject = nextSubjectValue || "anonymous";
    if (nextSubject === activeSubject) return;
    const previousSubject = activeSubject;
    const previousScope = scopeKeyFor(input, previousSubject);
    activeSubject = nextSubject;
    if (previousSubject !== "anonymous") {
      void purgePrivateScope(previousScope).catch(() => purgeLegacyPrivateScope(previousScope));
    }
  });
  input.signal.addEventListener("abort", unsubscribeSubject, { once: true });

  const listEnvelopes = async (
    keyPrefix: string,
    owner: ReturnType<typeof currentOwner>,
  ): Promise<StoredEnvelope[]> => {
    await ensureReady(owner);
    const database = await openDatabase();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const records = await requestResult(store.index("scopeKey").getAll(IDBKeyRange.only(owner.scopeKey))) as StoredEnvelope[];
    const now = Date.now();
    const available: StoredEnvelope[] = [];
    for (const record of records) {
      if (isExpired(record, now)) {
        store.delete(record.id);
      } else if (record.key.startsWith(keyPrefix)) {
        available.push(record);
      }
    }
    await transactionDone(transaction);
    return available.sort((left, right) => left.key.localeCompare(right.key));
  };

  return {
    async get<T extends JsonValue>(key: string, options?: ContractCallOptions) {
      if (operationAborted(input, options)) return failure("ABORTED", `Storage read aborted for ${key}.`);
      try {
        const owner = currentOwner();
        await ensureReady(owner);
        const database = await openDatabase();
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const id = recordId(owner.scopeKey, key);
        const envelope = await requestResult(store.get(id)) as StoredEnvelope | undefined;
        if (envelope && isExpired(envelope)) store.delete(id);
        await transactionDone(transaction);
        if (activeSubject !== owner.subject) return failure("ABORTED", "Storage identity changed during the read.");
        return contractSuccess(envelope && !isExpired(envelope) ? publicRecord<T>(envelope) : null);
      } catch (error) {
        return storageError(error);
      }
    },
    async set<T extends JsonValue>(key: string, value: T, options?: StorageWriteOptions) {
      if (operationAborted(input, options)) return failure("ABORTED", `Storage write aborted for ${key}.`);
      if (options?.sensitivity === "sensitive") {
        return failure("AUTHORIZATION_DENIED", "Sensitive records are network-only and cannot be persisted by shell storage.");
      }
      if (!key || !isJsonValue(value)) return failure("INVALID_INPUT", "Storage keys and values must be valid JSON data.");
      if (options?.ttlSeconds !== undefined && (!Number.isFinite(options.ttlSeconds) || options.ttlSeconds <= 0)) {
        return failure("INVALID_INPUT", "Storage TTL must be a positive number of seconds.");
      }
      try {
        const owner = currentOwner();
        await ensureReady(owner);
        const database = await openDatabase();
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const id = recordId(owner.scopeKey, key);
        const stored = await requestResult(store.get(id)) as StoredEnvelope | undefined;
        const previous = stored && !isExpired(stored) ? stored : undefined;
        if (stored && !previous) store.delete(id);
        if (options?.expectedVersion !== undefined && previous?.version !== options.expectedVersion) {
          transaction.abort();
          return failure("CONFLICT", `Storage version conflict for ${key}.`);
        }
        if (activeSubject !== owner.subject) {
          transaction.abort();
          return failure("ABORTED", "Storage identity changed during the write.");
        }
        const now = new Date().toISOString();
        const envelope: StoredEnvelope = {
          schemaVersion: 1,
          id,
          scopeKey: owner.scopeKey,
          subject: owner.subject,
          sensitivity: options?.sensitivity === "public" ? "public" : "private",
          key,
          value,
          version: (previous?.version ?? 0) + 1,
          createdAt: previous?.createdAt ?? now,
          updatedAt: now,
          ...(options?.ttlSeconds ? { expiresAt: new Date(Date.now() + options.ttlSeconds * 1_000).toISOString() } : {}),
        };
        store.put(envelope);
        await transactionDone(transaction);
        return contractSuccess(publicRecord<T>(envelope));
      } catch (error) {
        return storageError(error);
      }
    },
    async delete(key: string, options?: StorageWriteOptions) {
      if (operationAborted(input, options)) return failure("ABORTED", `Storage delete aborted for ${key}.`);
      try {
        const owner = currentOwner();
        await ensureReady(owner);
        const database = await openDatabase();
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const id = recordId(owner.scopeKey, key);
        const stored = await requestResult(store.get(id)) as StoredEnvelope | undefined;
        const current = stored && !isExpired(stored) ? stored : undefined;
        if (options?.expectedVersion !== undefined && current?.version !== options.expectedVersion) {
          transaction.abort();
          return failure("CONFLICT", `Storage version conflict for ${key}.`);
        }
        if (activeSubject !== owner.subject) {
          transaction.abort();
          return failure("ABORTED", "Storage identity changed during the delete.");
        }
        if (stored) store.delete(id);
        await transactionDone(transaction);
        return contractSuccess(Boolean(current));
      } catch (error) {
        return storageError(error);
      }
    },
    async list(keyPrefix = "", options?: ContractCallOptions) {
      if (operationAborted(input, options)) return failure("ABORTED", "Storage list aborted.");
      try {
        const owner = currentOwner();
        const records = await listEnvelopes(keyPrefix, owner);
        if (activeSubject !== owner.subject) return failure("ABORTED", "Storage identity changed during the list.");
        return contractSuccess(records.map((record) => publicRecord(record)));
      } catch (error) {
        return storageError(error);
      }
    },
    async clear(keyPrefix = "", options?: ContractCallOptions) {
      if (operationAborted(input, options)) return failure("ABORTED", "Storage clear aborted.");
      try {
        const owner = currentOwner();
        await ensureReady(owner);
        const database = await openDatabase();
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const records = await requestResult(store.index("scopeKey").getAll(IDBKeyRange.only(owner.scopeKey))) as StoredEnvelope[];
        const matches = records.filter((record) => record.key.startsWith(keyPrefix));
        if (activeSubject !== owner.subject) {
          transaction.abort();
          return failure("ABORTED", "Storage identity changed during the clear.");
        }
        matches.forEach((record) => store.delete(record.id));
        await transactionDone(transaction);
        return contractSuccess(matches.length);
      } catch (error) {
        return storageError(error);
      }
    },
    async migrate({ schema, fromVersion, toVersion, migrate, options }) {
      if (operationAborted(input, options)) return failure("ABORTED", `Storage migration aborted for ${schema}.`);
      if (!schema.trim() || toVersion <= fromVersion) {
        return failure("INVALID_INPUT", "Storage migration requires a schema name and an increasing version.");
      }
      try {
        const owner = currentOwner();
        const existing = await listEnvelopes("", owner);
        const migrated = await migrate(existing.map((record) => publicRecord(record)));
        if (!Array.isArray(migrated) || migrated.some((record) => !record.key || !isJsonValue(record.value))) {
          return failure("SCHEMA_MISMATCH", `Storage migration returned invalid records for ${schema}.`);
        }
        const database = await openDatabase();
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        if (activeSubject !== owner.subject) {
          transaction.abort();
          return failure("ABORTED", "Storage identity changed during the migration.");
        }
        const previousByKey = new Map(existing.map((record) => [record.key, record]));
        for (const record of migrated) {
          const previous = previousByKey.get(record.key);
          store.put({
            ...record,
            schemaVersion: 1,
            id: recordId(owner.scopeKey, record.key),
            scopeKey: owner.scopeKey,
            subject: owner.subject,
            sensitivity: previous?.sensitivity ?? "private",
          } satisfies StoredEnvelope);
        }
        const schemaKey = `__schema__:${schema}`;
        const now = new Date().toISOString();
        const previousSchema = previousByKey.get(schemaKey);
        store.put({
          schemaVersion: 1,
          id: recordId(owner.scopeKey, schemaKey),
          scopeKey: owner.scopeKey,
          subject: owner.subject,
          sensitivity: "private",
          key: schemaKey,
          value: toVersion,
          version: (previousSchema?.version ?? 0) + 1,
          createdAt: previousSchema?.createdAt ?? now,
          updatedAt: now,
        } satisfies StoredEnvelope);
        await transactionDone(transaction);
        return contractSuccess(undefined);
      } catch (error) {
        return failure("SCHEMA_MISMATCH", errorMessage(error));
      }
    },
  };
}
