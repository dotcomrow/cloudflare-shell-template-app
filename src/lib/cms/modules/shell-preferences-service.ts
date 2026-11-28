"use client";

import { contractFailure, contractSuccess } from "@dotcomrow/shell-contract";
import type {
  AuthSnapshot,
  ContractCallOptions,
  ContractError,
  ContractErrorCode,
  ContractResult,
  GraphqlResponse,
  GraphqlService,
  JsonObject,
  JsonValue,
  PreferencesService,
  UserPreferencesSnapshot,
} from "@dotcomrow/shell-contract";

type CreateShellPreferencesServiceInput = {
  signal: AbortSignal;
  auth: Pick<{ getSnapshot(): AuthSnapshot }, "getSnapshot">;
  graphql: GraphqlService;
};

type ContractFailure = {
  ok: false;
  error: ContractError;
  correlationId?: string;
};

const ACTIONS = {
  get: "gravitee_user_preferences_service_getuserpreferences",
  create: "gravitee_user_preferences_service_createuserpreferences",
  set: "gravitee_user_preferences_service_setuserpreference",
  delete: "gravitee_user_preferences_service_deleteuserpreference",
} as const;

const DOCUMENTS = {
  get: `
mutation ShellGetUserPreferences($input: json!) {
  ${ACTIONS.get}(input: $input)
}`,
  create: `
mutation ShellCreateUserPreferences($input: json!) {
  ${ACTIONS.create}(input: $input)
}`,
  set: `
mutation ShellSetUserPreference($input: json!) {
  ${ACTIONS.set}(input: $input)
}`,
  delete: `
mutation ShellDeleteUserPreference($input: json!) {
  ${ACTIONS.delete}(input: $input)
}`,
} as const;

const OPERATION_NAMES = {
  get: "ShellGetUserPreferences",
  create: "ShellCreateUserPreferences",
  set: "ShellSetUserPreference",
  delete: "ShellDeleteUserPreference",
} as const;

function failure<T>(
  code: ContractErrorCode,
  message: string,
  options?: ContractCallOptions,
  retryable = false,
  details?: JsonObject,
): ContractResult<T> {
  return contractFailure({
    code,
    message,
    retryable,
    ...(options?.correlationId ? { correlationId: options.correlationId } : {}),
    ...(details ? { details } : {}),
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function stableUserId(snapshot: AuthSnapshot): string | null {
  if (snapshot.status !== "authenticated") return null;
  const profile = asRecord(snapshot.profile);
  const value = typeof profile?.suncoast_identity_id === "string"
    ? profile.suncoast_identity_id.trim()
    : "";
  return value.length <= 512 && /^[a-z][a-z0-9._-]*:\S+$/i.test(value)
    ? value
    : null;
}

function validateJsonPointer(path: string): string | null {
  if (!path.startsWith("/")) return "Preference path must be an RFC 6901 JSON Pointer.";
  const segments = path.slice(1).split("/");
  if (segments.length > 32) return "Preference path may contain at most 32 segments.";
  for (const segment of segments) {
    if (/~(?:[^01]|$)/.test(segment)) return "Preference path contains an invalid JSON Pointer escape.";
    const decoded = segment.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!decoded || decoded.length > 128 || decoded.includes("\u0000")) {
      return "Preference path contains an invalid segment.";
    }
  }
  return null;
}

function statusFromUnknown(value: unknown, depth = 0): number | null {
  if (depth > 5) return null;
  if (typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599) return value;
  if (typeof value === "string") {
    const match = value.match(/(?:HTTP|status(?: code)?)\s*[:=]?\s*([1-5]\d{2})/i);
    return match ? Number.parseInt(match[1], 10) : null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const status = statusFromUnknown(entry, depth + 1);
      if (status) return status;
    }
    return null;
  }
  const record = asRecord(value);
  if (!record) return null;
  for (const key of ["status", "statusCode", "status_code", "message", "upstream", "internal", "response", "body"]) {
    if (key in record) {
      const status = statusFromUnknown(record[key], depth + 1);
      if (status) return status;
    }
  }
  return null;
}

function graphqlError(
  response: GraphqlResponse,
  options?: ContractCallOptions,
): ContractFailure | null {
  const errors = response.errors ?? [];
  if (!errors.length) return null;
  const status = statusFromUnknown(errors);
  const message = errors.map((error) => error.message).filter(Boolean).join("; ") || "Preferences request failed.";
  const mapping: Record<number, ContractErrorCode> = {
    400: "INVALID_INPUT",
    401: "AUTHENTICATION_REQUIRED",
    403: "AUTHORIZATION_DENIED",
    404: "NOT_FOUND",
    409: "CONFLICT",
    429: "RATE_LIMITED",
  };
  const code = status ? (mapping[status] ?? (status >= 500 ? "SERVICE_UNAVAILABLE" : "UNKNOWN")) : "SERVICE_UNAVAILABLE";
  return failure(code, message, options, code === "SERVICE_UNAVAILABLE" || code === "RATE_LIMITED", {
    ...(status ? { upstreamStatus: status } : {}),
  }) as ContractFailure;
}

function transportError(
  error: ContractError,
  options?: ContractCallOptions,
): ContractFailure {
  const status = statusFromUnknown(error.details);
  if (!status) return contractFailure(error) as ContractFailure;
  const mapping: Record<number, ContractErrorCode> = {
    400: "INVALID_INPUT",
    401: "AUTHENTICATION_REQUIRED",
    403: "AUTHORIZATION_DENIED",
    404: "NOT_FOUND",
    409: "CONFLICT",
    429: "RATE_LIMITED",
  };
  const code = mapping[status] ?? (status >= 500 ? "SERVICE_UNAVAILABLE" : "UNKNOWN");
  return failure(code, error.message, options, error.retryable, {
    ...error.details,
    upstreamStatus: status,
  }) as ContractFailure;
}

function preferenceObject(
  response: GraphqlResponse,
  action: string,
  userId: string,
  options?: ContractCallOptions,
): ContractResult<UserPreferencesSnapshot> {
  const data = asRecord(response.data);
  const preferences = asRecord(data?.[action]);
  if (!data || !preferences) {
    return failure(
      "SCHEMA_MISMATCH",
      "The preferences service returned an unexpected response.",
      options,
    );
  }
  return contractSuccess({ userId, preferences: preferences as JsonObject }, options?.correlationId);
}

function requestOptions(signal: AbortSignal, options?: ContractCallOptions): ContractCallOptions {
  return {
    signal: options?.signal ?? signal,
    ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options?.correlationId ? { correlationId: options.correlationId } : {}),
  };
}

export function createShellPreferencesService(
  input: CreateShellPreferencesServiceInput,
): PreferencesService {
  let cacheUserId: string | null = null;
  let cacheLoaded = false;
  let cachedPreferences: UserPreferencesSnapshot | null = null;
  let cacheLoad: Promise<ContractResult<UserPreferencesSnapshot | null>> | null = null;
  let cacheGeneration = 0;

  function currentUserId(options?: ContractCallOptions): ContractResult<string> {
    const snapshot = input.auth.getSnapshot();
    if (snapshot.status !== "authenticated") {
      return failure(
        "AUTHENTICATION_REQUIRED",
        "Sign in before accessing preferences.",
        options,
      );
    }
    const userId = stableUserId(snapshot);
    if (!userId) {
      return failure(
        "AUTHENTICATION_REQUIRED",
        "The authenticated session does not contain a provider-prefixed suncoast_identity_id.",
        options,
      );
    }
    return contractSuccess(userId, options?.correlationId);
  }

  function cloneSnapshot(value: UserPreferencesSnapshot | null): UserPreferencesSnapshot | null {
    return value === null
      ? null
      : { userId: value.userId, preferences: structuredClone(value.preferences) };
  }

  function alignCacheIdentity(userId: string): void {
    if (cacheUserId === userId) return;
    cacheUserId = userId;
    cacheLoaded = false;
    cachedPreferences = null;
    cacheLoad = null;
    cacheGeneration += 1;
  }

  function invalidateCache(userId: string): void {
    alignCacheIdentity(userId);
    cacheLoaded = false;
    cachedPreferences = null;
    cacheLoad = null;
    cacheGeneration += 1;
  }

  async function execute(
    operation: keyof typeof ACTIONS,
    variables: JsonObject,
    options?: ContractCallOptions,
  ): Promise<ContractResult<{ response: GraphqlResponse; userId: string }>> {
    const identity = currentUserId(options);
    if (!identity.ok) return identity;
    const userId = identity.value;
    alignCacheIdentity(userId);
    const result = await input.graphql.execute({
      target: "platform-graphql",
      document: DOCUMENTS[operation],
      operationName: OPERATION_NAMES[operation],
      variables: { input: variables },
      transport: "websocket",
      ...requestOptions(input.signal, options),
    });
    if (!result.ok) return transportError(result.error, options);
    return contractSuccess({ response: result.value, userId }, options?.correlationId);
  }

  async function loadCompletePreferences(
    userId: string,
    options?: ContractCallOptions,
  ): Promise<ContractResult<UserPreferencesSnapshot | null>> {
    alignCacheIdentity(userId);
    if (cacheLoaded) {
      return contractSuccess(cloneSnapshot(cachedPreferences), options?.correlationId);
    }
    if (cacheLoad) {
      const pending = await cacheLoad;
      return pending.ok
        ? contractSuccess(cloneSnapshot(pending.value), options?.correlationId)
        : pending;
    }

    const generation = cacheGeneration;
    const pending = (async (): Promise<ContractResult<UserPreferencesSnapshot | null>> => {
      const result = await execute("get", {}, options);
      if (!result.ok) return result;
      const error = graphqlError(result.value.response, options);
      if (error) {
        if (error.error.code !== "NOT_FOUND") return error;
        if (cacheUserId === userId && cacheGeneration === generation) {
          cachedPreferences = null;
          cacheLoaded = true;
        }
        return contractSuccess(null, options?.correlationId);
      }
      const parsed = preferenceObject(result.value.response, ACTIONS.get, result.value.userId, options);
      if (!parsed.ok) return parsed;
      if (cacheUserId === userId && cacheGeneration === generation) {
        cachedPreferences = cloneSnapshot(parsed.value);
        cacheLoaded = true;
      }
      return contractSuccess(cloneSnapshot(parsed.value), options?.correlationId);
    })();
    cacheLoad = pending;
    try {
      return await pending;
    } finally {
      if (cacheLoad === pending) cacheLoad = null;
    }
  }

  async function reloadAfterMutation(
    userId: string,
    options?: ContractCallOptions,
  ): Promise<ContractResult<UserPreferencesSnapshot | null>> {
    invalidateCache(userId);
    return loadCompletePreferences(userId, options);
  }

  async function reloadRequiredAfterMutation(
    userId: string,
    options?: ContractCallOptions,
  ): Promise<ContractResult<UserPreferencesSnapshot>> {
    const reloaded = await reloadAfterMutation(userId, options);
    if (!reloaded.ok) return reloaded;
    return reloaded.value
      ? contractSuccess(reloaded.value, options?.correlationId)
      : failure(
          "SCHEMA_MISMATCH",
          "The preference document was missing after a successful mutation.",
          options,
        );
  }

  return {
    async get(options) {
      const identity = currentUserId(options);
      if (!identity.ok) return identity;
      return loadCompletePreferences(identity.value, options);
    },

    async create(preferences, options) {
      const result = await execute("create", { body: preferences }, options);
      if (!result.ok) return result;
      const error = graphqlError(result.value.response, options);
      if (error) return error;
      const written = preferenceObject(result.value.response, ACTIONS.create, result.value.userId, options);
      if (!written.ok) return written;
      return reloadRequiredAfterMutation(result.value.userId, options);
    },

    async set(path, value, options) {
      const pathError = validateJsonPointer(path);
      if (pathError) return failure("INVALID_INPUT", pathError, options);
      const result = await execute("set", { body: { path, value } }, options);
      if (!result.ok) return result;
      const error = graphqlError(result.value.response, options);
      if (error) return error;
      const written = preferenceObject(result.value.response, ACTIONS.set, result.value.userId, options);
      if (!written.ok) return written;
      return reloadRequiredAfterMutation(result.value.userId, options);
    },

    async delete(path, options) {
      if (path !== undefined) {
        const pathError = validateJsonPointer(path);
        if (pathError) return failure("INVALID_INPUT", pathError, options);
      }
      const result = await execute("delete", path === undefined ? {} : { query: { path } }, options);
      if (!result.ok) return result;
      const error = graphqlError(result.value.response, options);
      if (error) return error;
      const data = asRecord(result.value.response.data);
      if (!data || !(ACTIONS.delete in data)) {
        return failure(
          "SCHEMA_MISMATCH",
          "The preferences service returned an unexpected response.",
          options,
        );
      }
      if (data[ACTIONS.delete] !== null) {
        const written = preferenceObject(result.value.response, ACTIONS.delete, result.value.userId, options);
        if (!written.ok) return written;
      }
      return reloadAfterMutation(result.value.userId, options);
    },
  };
}
