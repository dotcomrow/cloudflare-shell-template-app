"use client";

import {
  SUNCOAST_SHELL_CONTRACT_NAME,
  SUNCOAST_SHELL_CONTRACT_VERSION,
  contractFailure,
  contractSuccess,
} from "@dotcomrow/shell-contract";
import type {
  AuthSnapshot,
  CachePolicy,
  CapabilityGrant,
  ContractCallOptions,
  ContractErrorCode,
  ContractResult,
  DeviceSnapshot,
  EventEnvelope,
  GraphqlResponse,
  HttpBody,
  HttpRequest,
  HttpResponse,
  JsonObject,
  JsonValue,
  NavigationTarget,
  NetworkSnapshot,
  NotificationContext,
  RealtimeSubscription,
  ShellRuntimeV1,
  ShellServices,
  StorageRecord,
  StorageWriteOptions,
  UpdateSnapshot,
} from "@dotcomrow/shell-contract";
import {
  getAuthState,
  getRuntimeDeviceProfileSnapshot,
  getSuncoastAuth,
  subscribeToAuthState,
} from "@lib/auth/runtime";
import type { AuthState } from "@lib/auth/types";
import { createClientLogger } from "@lib/cms/logging";
import {
  createShellSyncService,
  parseShellSyncCapabilityPolicy,
  shellSyncSupported,
} from "./shell-sync-service";

type LegacyEnvironment = {
  cacheKey?: string;
  contentHash?: string;
  source?: string;
  graphql?: {
    httpUrl?: string;
    wsUrl?: string;
    authToken?: string;
  };
};

export type CreateShellRuntimeV1Input = {
  moduleKey: string;
  moduleVersion: string;
  instanceId: string;
  signal: AbortSignal;
  environment: LegacyEnvironment;
  /** Host-resolved service targets available only to this module instance. */
  targets?: Record<string, string>;
  /** Manifest-declared synchronization limits and operation allowlist. */
  syncPolicy?: JsonObject;
};

type StoredEnvelope = {
  key: string;
  value: JsonValue;
  version: number;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
  sensitivity?: "public" | "private";
};

type BrowserNotificationState = {
  browser_push?: {
    available?: boolean;
    permission?: NotificationPermission | "unsupported";
    browser_installation_id?: string;
    subscription_id?: string | null;
    reason?: string;
  };
};

type BrowserNotificationApi = {
  getState(): BrowserNotificationState;
  ensureRegistered(): Promise<BrowserNotificationState>;
  requestPermissionAndRegister(): Promise<BrowserNotificationState>;
  subscribe(listener: (state: BrowserNotificationState) => void): () => void;
};

type RuntimeGlobal = Record<string, unknown> & {
  contractTargets?: Record<string, string>;
  moduleRegistryUrl?: string;
  moduleRegistry?: { url?: string; registryUrl?: string };
};

type WindowWithRuntimeServices = Window & {
  __SUNCOAST_RUNTIME__?: RuntimeGlobal;
  __SUNCOAST_BROWSER_NOTIFICATIONS__?: BrowserNotificationApi;
};

const log = createClientLogger("shell-runtime-v1");
const eventLatest = new Map<string, EventEnvelope>();
const updateListeners = new Set<(snapshot: UpdateSnapshot) => void>();
const navigationListeners = new Set<(target: NavigationTarget) => void>();
const notifyNavigationListeners = () => {
  const target = currentNavigationTarget();
  navigationListeners.forEach((listener) => listener(target));
};
let dirtyState: { dirty: boolean; reason?: string } = { dirty: false };
let updateState: UpdateSnapshot = {
  state: "idle",
  currentVersion: "unknown",
  mandatory: false,
};

type PlatformGraphqlCredentialCache = {
  sourceToken: string;
  exchangeUrl: string;
  appSlug: string;
  accessToken: string;
  expiresAt: number | null;
};

class TargetCredentialError extends Error {
  constructor(
    readonly code: ContractErrorCode,
    message: string,
    readonly retryable = false,
    readonly details?: JsonObject,
  ) {
    super(message);
    this.name = "TargetCredentialError";
  }
}

let platformGraphqlCredentialCache: PlatformGraphqlCredentialCache | null = null;

function failure<T>(
  code: ContractErrorCode,
  message: string,
  retryable = false,
  details?: JsonObject,
): ContractResult<T> {
  return contractFailure({ code, message, retryable, ...(details ? { details } : {}) });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asJsonRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "string" && value.trim()) {
    try {
      return asRecord(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return asRecord(value);
}

function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

function toJsonValue(value: unknown, depth = 0): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (depth >= 8) return null;
  if (Array.isArray(value)) return value.map((entry) => toJsonValue(entry, depth + 1));
  if (value && typeof value === "object") {
    const output: JsonObject = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined && typeof entry !== "function" && typeof entry !== "symbol") {
        output[key] = toJsonValue(entry, depth + 1);
      }
    }
    return output;
  }
  return null;
}

function uniqueStrings(values: unknown[]): string[] {
  return Array.from(new Set(values.flatMap((value) => {
    if (Array.isArray(value)) return value.map((entry) => asString(entry)).filter(Boolean);
    const single = asString(value);
    return single ? [single] : [];
  })));
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  if (!token || typeof window === "undefined") return {};
  const encoded = token.split(".")[1];
  if (!encoded) return {};
  try {
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    return asRecord(JSON.parse(window.atob(`${normalized}${"=".repeat((4 - normalized.length % 4) % 4)}`)));
  } catch {
    return {};
  }
}

function jwtExpiryMs(token: string): number | null {
  const exp = decodeJwtPayload(token).exp;
  if (typeof exp === "number" && Number.isFinite(exp) && exp > 0) return Math.floor(exp * 1000);
  if (typeof exp === "string") {
    const parsed = Number.parseInt(exp, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed * 1000;
  }
  return null;
}

function tokenContainsHasuraClaims(token: string): boolean {
  const payload = decodeJwtPayload(token);
  const claims = payload["https://hasura.io/jwt/claims"];
  if (claims && typeof claims === "object" && !Array.isArray(claims)) return true;
  if (typeof claims === "string" && Object.keys(asJsonRecord(claims)).length > 0) return true;
  const nestedClaims = asRecord(asRecord(payload["https://hasura"])["io/jwt/claims"]);
  if (Object.keys(nestedClaims).length > 0) return true;
  return Object.keys(payload).some((key) => key.startsWith("https://hasura.io/jwt/claims."));
}

function rolesAndPermissions(state: AuthState): { roles: string[]; permissions: string[] } {
  const claims = decodeJwtPayload(state.accessToken || state.idToken);
  const realmAccess = asRecord(claims.realm_access);
  const resourceAccess = asRecord(claims.resource_access);
  const resourceRoles = Object.values(resourceAccess).flatMap((entry) => {
    const roles = asRecord(entry).roles;
    return Array.isArray(roles) ? roles : [];
  });
  const hasuraClaims = asJsonRecord(claims["https://hasura.io/jwt/claims"]);
  const suncoastClaims = asRecord(claims.suncoast);
  const profile = asRecord(state.profile);
  const profileSuncoast = asRecord(profile.suncoast);
  return {
    roles: uniqueStrings([
      realmAccess.roles,
      resourceRoles,
      claims.suncoast_roles,
      claims.suncoastRoles,
      suncoastClaims.roles,
      claims.roles,
      claims.role,
      hasuraClaims["x-hasura-allowed-roles"],
      hasuraClaims["x-hasura-default-role"],
      profile.suncoast_roles,
      profile.suncoastRoles,
      profileSuncoast.roles,
      profile.roles,
      profile.role,
    ]),
    permissions: uniqueStrings([
      claims.permissions,
      claims.permission,
      suncoastClaims.permissions,
      profile.permissions,
      profile.permission,
      profileSuncoast.permissions,
    ]),
  };
}

function toAuthSnapshot(state = getAuthState()): AuthSnapshot {
  const { roles, permissions } = rolesAndPermissions(state);
  const claims = decodeJwtPayload(state.accessToken || state.idToken);
  const profile = toJsonValue(state.profile);
  const now = Date.now();
  const expired = Boolean(state.expiresAt && state.expiresAt <= now);
  return {
    status: expired
      ? "expired"
      : state.isAuthenticated
        ? "authenticated"
        : state.status === "idle"
          ? "unknown"
          : "anonymous",
    ...(asString(state.profile?.sub ?? claims.sub) ? { subject: asString(state.profile?.sub ?? claims.sub) } : {}),
    ...(profile && typeof profile === "object" && !Array.isArray(profile) ? { profile } : {}),
    roles,
    permissions,
    ...(state.expiresAt ? { expiresAt: new Date(state.expiresAt).toISOString() } : {}),
    ...(asString(claims.sid) ? { sessionId: asString(claims.sid) } : {}),
  };
}

function rootElement(): HTMLElement | null {
  return typeof document === "undefined" ? null : document.getElementById("cms-root");
}

function parseCacheIdentity(cacheKey: string): {
  appId: string;
  siteKey: string;
  channel: string;
  slug: string;
  locale: string;
} {
  const parts = cacheKey.split(":");
  if (parts.length >= 7) {
    return {
      appId: parts[2] || "default",
      siteKey: parts[3] || "default",
      channel: parts[4] || "prod",
      slug: parts[5] || "home",
      locale: parts[6] || "en",
    };
  }
  return { appId: "default", siteKey: "default", channel: "prod", slug: "home", locale: "en" };
}

function releaseChannel(value: string): "development" | "preview" | "production" {
  if (value === "preview") return "preview";
  if (value === "development" || value === "dev" || value === "local") return "development";
  return "production";
}

function currentNavigationTarget(): NavigationTarget {
  if (typeof window === "undefined") return { route: "/" };
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of new URLSearchParams(window.location.search)) {
    const existing = query[key];
    query[key] = existing === undefined
      ? value
      : Array.isArray(existing)
        ? [...existing, value]
        : [existing, value];
  }
  return { route: window.location.pathname, query, state: toJsonValue(history.state) as JsonObject };
}

function targetBaseUrl(
  target: string,
  environment: LegacyEnvironment,
  targets?: Record<string, string>,
): string {
  if (typeof window === "undefined") return "";
  const moduleTarget = asString(targets?.[target]);
  if (moduleTarget) return moduleTarget;
  const runtime = (window as WindowWithRuntimeServices).__SUNCOAST_RUNTIME__ ?? {};
  const configuredTargets = asRecord(runtime.contractTargets);
  const configured = asString(configuredTargets[target]);
  if (configured) return configured;
  if (target === "shell") return window.location.origin;
  if (target === "platform-graphql") {
    return asString(environment.graphql?.httpUrl) || asString(rootElement()?.dataset.graphqlHttpUrl);
  }
  if (target === "module-registry") {
    const registry = asRecord(runtime.moduleRegistry);
    return asString(runtime.moduleRegistryUrl) || asString(registry.url) || asString(registry.registryUrl);
  }
  if (target === "auth-gateway") return asString(getSuncoastAuth().config.gatewayUrl);
  return "";
}

function requestUrl(baseUrl: string, path: string, query?: HttpRequest["query"]): string {
  const normalizedBase = baseUrl.trim();
  if (!normalizedBase) return "";
  let url: URL;
  if (!path.trim()) {
    url = new URL(normalizedBase, window.location.origin);
  } else {
    const base = normalizedBase.endsWith("/") ? normalizedBase : `${normalizedBase}/`;
    url = new URL(path.replace(/^\/+/, ""), base);
  }
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function linkedSignal(runtimeSignal: AbortSignal, options?: ContractCallOptions): {
  signal: AbortSignal;
  dispose(): void;
} {
  const controller = new AbortController();
  const signals = [runtimeSignal, options?.signal].filter((signal): signal is AbortSignal => Boolean(signal));
  const abort = () => controller.abort();
  for (const signal of signals) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", abort, { once: true });
  }
  const timeout = options?.timeoutMs && options.timeoutMs > 0
    ? window.setTimeout(abort, options.timeoutMs)
    : null;
  return {
    signal: controller.signal,
    dispose() {
      if (timeout !== null) window.clearTimeout(timeout);
      signals.forEach((signal) => signal.removeEventListener("abort", abort));
    },
  };
}

function requestBody(body: HttpBody | undefined, headers: Headers): BodyInit | undefined {
  if (body === undefined) return undefined;
  if (
    typeof body === "string"
    || body instanceof ArrayBuffer
    || body instanceof Blob
    || body instanceof FormData
    || body instanceof URLSearchParams
  ) return body;
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  return JSON.stringify(body);
}

async function parseResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return null;
  const text = await response.text();
  if (!text) return null;
  if (response.headers.get("content-type")?.includes("json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

function isGraviteeUpstreamAuthenticationFailure(payload: unknown): boolean {
  const errors = asRecord(payload).errors;
  if (!Array.isArray(errors)) return false;
  return errors.some((rawError) => {
    const error = asRecord(rawError);
    const message = asString(error.message).toLowerCase();
    if (message.includes("upstream http 401") || message.includes("request is terminated")) {
      return true;
    }
    const extensions = asRecord(error.extensions);
    if (asString(extensions.code) !== "upstream_http_error") return false;
    const upstream = asRecord(extensions.upstream);
    return upstream.status === 401
      || asString(upstream.status) === "401"
      || asString(upstream.http_status_code) === "401";
  });
}

function gatewayTokenExchangeUrl(gatewayUrl: string, configuredPath?: string): string {
  const baseUrl = gatewayUrl.trim();
  if (!baseUrl) return "";
  const normalizedPath = asString(configuredPath, "/v1/auth/token-exchange");
  const exchangePath = normalizedPath.endsWith("/exchange")
    ? `${normalizedPath.slice(0, -"/exchange".length)}/token-exchange`
    : normalizedPath;
  try {
    return new URL(exchangePath, baseUrl).toString();
  } catch {
    return "";
  }
}

async function platformGraphqlAccessToken(
  environment: LegacyEnvironment,
  signal: AbortSignal,
): Promise<string> {
  const auth = getSuncoastAuth();
  await auth.ensureFreshToken(30);
  const sourceToken = auth.getAccessToken();
  const configuredGraphqlToken = asString(environment.graphql?.authToken);

  if (!sourceToken) {
    platformGraphqlCredentialCache = null;
    if (tokenContainsHasuraClaims(configuredGraphqlToken)) return configuredGraphqlToken;
    return "";
  }
  if (tokenContainsHasuraClaims(sourceToken)) {
    platformGraphqlCredentialCache = null;
    return sourceToken;
  }

  const exchangeUrl = gatewayTokenExchangeUrl(auth.config.gatewayUrl ?? "", auth.config.gatewayExchangePath);
  const appSlug = asString(auth.config.gatewayAppSlug);
  if (!exchangeUrl || !appSlug) {
    throw new TargetCredentialError(
      "CAPABILITY_UNAVAILABLE",
      "Shell-owned Hasura token exchange is not configured for platform-graphql.",
      false,
      { target: "platform-graphql" },
    );
  }

  const cached = platformGraphqlCredentialCache;
  if (
    cached
    && cached.sourceToken === sourceToken
    && cached.exchangeUrl === exchangeUrl
    && cached.appSlug === appSlug
    && cached.accessToken
    && (!cached.expiresAt || Date.now() + 30_000 < cached.expiresAt)
  ) {
    log.debug("graphql_credential_cache_hit", { target: "platform-graphql", appSlug });
    return cached.accessToken;
  }

  log.info("graphql_credential_exchange_start", { target: "platform-graphql", appSlug });
  const response = await fetch(exchangeUrl, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${sourceToken}`,
    },
    body: JSON.stringify({
      app_slug: appSlug,
      subject_token: sourceToken,
      request_hasura_claims: true,
    }),
    signal,
  });
  const payload = await parseResponseBody(response);
  if (!response.ok) {
    const code: ContractErrorCode = response.status === 401
      ? "AUTHENTICATION_REQUIRED"
      : response.status === 403
        ? "AUTHORIZATION_DENIED"
        : "SERVICE_UNAVAILABLE";
    log.warn("graphql_credential_exchange_failed", {
      target: "platform-graphql",
      appSlug,
      status: response.status,
    });
    throw new TargetCredentialError(
      code,
      `Hasura credential exchange returned ${response.status}.`,
      response.status === 408 || response.status === 429 || response.status >= 500,
      { target: "platform-graphql", status: response.status },
    );
  }

  const payloadRecord = asRecord(payload);
  const exchangedToken = asString(payloadRecord.access_token, asString(payloadRecord.token));
  if (!exchangedToken || !tokenContainsHasuraClaims(exchangedToken)) {
    throw new TargetCredentialError(
      "SERVICE_UNAVAILABLE",
      "Hasura credential exchange did not return a token with Hasura claims.",
      false,
      { target: "platform-graphql" },
    );
  }

  const expiresInSeconds = typeof payloadRecord.expires_in === "number"
    ? payloadRecord.expires_in
    : Number.parseInt(asString(payloadRecord.expires_in), 10);
  const expiresAt = jwtExpiryMs(exchangedToken)
    ?? (Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
      ? Date.now() + Math.floor(expiresInSeconds * 1000)
      : Date.now() + 60_000);

  platformGraphqlCredentialCache = {
    sourceToken,
    exchangeUrl,
    appSlug,
    accessToken: exchangedToken,
    expiresAt,
  };
  log.info("graphql_credential_exchange_success", { target: "platform-graphql", appSlug });
  return exchangedToken;
}

async function targetAccessToken(
  target: string,
  environment: LegacyEnvironment,
  signal: AbortSignal,
): Promise<string> {
  if (target === "platform-graphql") return platformGraphqlAccessToken(environment, signal);
  const auth = getSuncoastAuth();
  await auth.ensureFreshToken(30);
  return auth.getAccessToken();
}

function createHttpService(
  runtimeSignal: AbortSignal,
  environment: LegacyEnvironment,
  targets?: Record<string, string>,
): ShellServices["http"] {
  return {
    async request<T = JsonValue>(request: HttpRequest): Promise<ContractResult<HttpResponse<T>>> {
      const baseUrl = targetBaseUrl(request.target, environment, targets);
      if (!baseUrl) {
        return failure("NOT_FOUND", `Unknown or unconfigured HTTP target: ${request.target}`);
      }
      const url = requestUrl(baseUrl, request.path, request.query);
      const linked = linkedSignal(runtimeSignal, request);
      try {
        const baseHeaders = new Headers(request.headers);
        if (request.target === "platform-graphql" || request.target === "vm-statistics") {
          baseHeaders.delete("authorization");
        }
        if (request.idempotencyKey) baseHeaders.set("idempotency-key", request.idempotencyKey);
        if (request.cacheMode === "bypass" || request.cacheMode === "refresh") {
          baseHeaders.set("cache-control", "no-store");
        }
        const execute = async (accessToken: string) => {
          const headers = new Headers(baseHeaders);
          if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
          const response = await fetch(url, {
            method: request.method ?? "GET",
            headers,
            body: requestBody(request.body, headers),
            credentials: "omit",
            cache: request.cacheMode === "default" || !request.cacheMode ? "default" : "no-store",
            signal: linked.signal,
          });
          return { response, data: await parseResponseBody(response) };
        };

        const accessToken = await targetAccessToken(request.target, environment, linked.signal);
        let attempt = await execute(accessToken);
        if (
          request.target === "vm-statistics"
          && attempt.response.status === 401
          && isGraviteeUpstreamAuthenticationFailure(attempt.data)
        ) {
          const exchangedToken = await platformGraphqlAccessToken(environment, linked.signal);
          if (exchangedToken && exchangedToken !== accessToken) {
            log.info("http_credential_exchange_retry", { target: request.target });
            attempt = await execute(exchangedToken);
          }
        }
        const { response, data } = attempt;
        if (!response.ok) {
          return failure(
            response.status === 401
              ? "AUTHENTICATION_REQUIRED"
              : response.status === 403
                ? "AUTHORIZATION_DENIED"
                : response.status === 409
                  ? "CONFLICT"
                  : response.status === 429
                    ? "RATE_LIMITED"
                    : response.status === 408
                      ? "TIMEOUT"
                      : "SERVICE_UNAVAILABLE",
            `HTTP target ${request.target} returned ${response.status}.`,
            response.status === 408 || response.status === 429 || response.status >= 500,
            { status: response.status, target: request.target, response: toJsonValue(data) },
          );
        }
        return contractSuccess({
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
          data: data as T,
          fromCache: response.headers.get("x-shell-cache") === "hit",
          receivedAt: new Date().toISOString(),
        }, request.correlationId);
      } catch (error) {
        if (error instanceof TargetCredentialError) {
          return failure(error.code, error.message, error.retryable, error.details);
        }
        return failure(
          linked.signal.aborted ? "ABORTED" : "NETWORK_UNAVAILABLE",
          errorMessage(error),
          !linked.signal.aborted,
          { target: request.target },
        );
      } finally {
        linked.dispose();
      }
    },
  };
}

function storagePrefix(input: CreateShellRuntimeV1Input, subject = toAuthSnapshot().subject ?? "anonymous"): string {
  const root = rootElement();
  const identity = parseCacheIdentity(asString(root?.dataset.cacheKey, input.environment.cacheKey));
  return [
    "suncoast.contract.v1",
    identity.appId,
    identity.siteKey,
    releaseChannel(identity.channel),
    input.moduleKey,
    input.instanceId,
    subject,
  ].map(encodeURIComponent).join(":");
}

function createStorageService(input: CreateShellRuntimeV1Input): ShellServices["storage"] {
  let activeSubject = toAuthSnapshot().subject ?? "anonymous";
  const prefix = () => storagePrefix(input, activeSubject);
  const fullKey = (key: string) => `${prefix()}:${encodeURIComponent(key)}`;
  const purgePrivateSubjectRecords = (subject: string) => {
    const subjectPrefix = `${storagePrefix(input, subject)}:`;
    const keysToDelete: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const storedKey = localStorage.key(index);
      if (!storedKey?.startsWith(subjectPrefix)) continue;
      try {
        const envelope = JSON.parse(localStorage.getItem(storedKey) ?? "null") as StoredEnvelope | null;
        if (envelope?.sensitivity !== "public") keysToDelete.push(storedKey);
      } catch {
        keysToDelete.push(storedKey);
      }
    }
    keysToDelete.forEach((key) => localStorage.removeItem(key));
  };
  const unsubscribeAuth = subscribeToAuthState((state) => {
    const nextSubject = toAuthSnapshot(state).subject ?? "anonymous";
    if (nextSubject === activeSubject) return;
    if (activeSubject !== "anonymous") purgePrivateSubjectRecords(activeSubject);
    activeSubject = nextSubject;
  });
  input.signal.addEventListener("abort", unsubscribeAuth, { once: true });
  const read = <T extends JsonValue>(key: string): StorageRecord<T> | null => {
    const raw = localStorage.getItem(fullKey(key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredEnvelope;
    if (parsed.expiresAt && Date.parse(parsed.expiresAt) <= Date.now()) {
      localStorage.removeItem(fullKey(key));
      return null;
    }
    return parsed as StorageRecord<T>;
  };
  return {
    async get<T extends JsonValue>(key: string) {
      try {
        return contractSuccess(read<T>(key));
      } catch (error) {
        return failure("UNKNOWN", errorMessage(error));
      }
    },
    async set<T extends JsonValue>(key: string, value: T, options?: StorageWriteOptions) {
      try {
        if (options?.sensitivity === "sensitive") {
          return failure(
            "AUTHORIZATION_DENIED",
            "Sensitive records cannot be stored by the localStorage compatibility backend.",
          );
        }
        const previous = read<T>(key);
        if (options?.expectedVersion !== undefined && previous?.version !== options.expectedVersion) {
          return failure("CONFLICT", `Storage version conflict for ${key}.`);
        }
        const now = new Date().toISOString();
        const record: StorageRecord<T> = {
          key,
          value,
          version: (previous?.version ?? 0) + 1,
          createdAt: previous?.createdAt ?? now,
          updatedAt: now,
          ...(options?.ttlSeconds ? { expiresAt: new Date(Date.now() + options.ttlSeconds * 1000).toISOString() } : {}),
        };
        localStorage.setItem(fullKey(key), JSON.stringify({
          ...record,
          sensitivity: options?.sensitivity ?? "private",
        } satisfies StoredEnvelope));
        return contractSuccess(record);
      } catch (error) {
        return failure("QUOTA_EXCEEDED", errorMessage(error));
      }
    },
    async delete(key: string, options?: StorageWriteOptions) {
      try {
        const current = read(key);
        if (options?.expectedVersion !== undefined && current?.version !== options.expectedVersion) {
          return failure("CONFLICT", `Storage version conflict for ${key}.`);
        }
        localStorage.removeItem(fullKey(key));
        return contractSuccess(Boolean(current));
      } catch (error) {
        return failure("UNKNOWN", errorMessage(error));
      }
    },
    async list(keyPrefix = "") {
      try {
        const records: StorageRecord[] = [];
        for (let index = 0; index < localStorage.length; index += 1) {
          const storedKey = localStorage.key(index);
          const activePrefix = prefix();
          if (!storedKey?.startsWith(`${activePrefix}:`)) continue;
          const logicalKey = decodeURIComponent(storedKey.slice(activePrefix.length + 1));
          if (!logicalKey.startsWith(keyPrefix)) continue;
          const record = read(logicalKey);
          if (record) records.push(record);
        }
        return contractSuccess(records);
      } catch (error) {
        return failure("UNKNOWN", errorMessage(error));
      }
    },
    async clear(keyPrefix = "") {
      const result = await this.list(keyPrefix);
      if (!result.ok) return result;
      result.value.forEach((record) => localStorage.removeItem(fullKey(record.key)));
      return contractSuccess(result.value.length);
    },
    async migrate({ schema, fromVersion, toVersion, migrate }) {
      if (toVersion <= fromVersion) return failure("INVALID_INPUT", "Storage migration must increase its version.");
      const listed = await this.list();
      if (!listed.ok) return listed;
      try {
        const migrated = await migrate(listed.value);
        for (const record of migrated) {
          localStorage.setItem(fullKey(record.key), JSON.stringify({
            ...record,
            sensitivity: "private",
          } satisfies StoredEnvelope));
        }
        localStorage.setItem(fullKey(`__schema__:${schema}`), JSON.stringify({
          key: `__schema__:${schema}`,
          value: toVersion,
          version: toVersion,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          sensitivity: "private",
        } satisfies StoredEnvelope));
        return contractSuccess(undefined);
      } catch (error) {
        return failure("SCHEMA_MISMATCH", errorMessage(error));
      }
    },
  };
}

function createCacheService(input: CreateShellRuntimeV1Input): ShellServices["cache"] {
  const identity = parseCacheIdentity(asString(rootElement()?.dataset.cacheKey, input.environment.cacheKey));
  const cacheName = `suncoast-contract-v1:${identity.appId}:${identity.siteKey}:${releaseChannel(identity.channel)}:${input.moduleKey}`;
  const requestFor = (namespace: string, key: string) => new Request(
    `${window.location.origin}/__shell-contract-cache__/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`,
  );
  return {
    async match<T extends JsonValue>(namespace: string, key: string) {
      if (!("caches" in window)) return failure("CAPABILITY_UNAVAILABLE", "Cache Storage is unavailable.");
      try {
        const cache = await caches.open(cacheName);
        const response = await cache.match(requestFor(namespace, key));
        if (!response) return contractSuccess(null);
        const expiresAt = Number(response.headers.get("x-shell-expires-at") || "0");
        if (expiresAt && expiresAt <= Date.now()) {
          await cache.delete(requestFor(namespace, key));
          return contractSuccess(null);
        }
        return contractSuccess(await response.json() as T);
      } catch (error) {
        return failure("UNKNOWN", errorMessage(error));
      }
    },
    async put(namespace: string, key: string, value: JsonValue, policy: CachePolicy) {
      if (policy.strategy === "network-only") return failure("INVALID_INPUT", "Network-only data cannot be put in Cache Storage.");
      if (policy.classification !== "public") {
        return failure("AUTHORIZATION_DENIED", "The compatibility facade only caches explicitly public data.");
      }
      if (!("caches" in window)) return failure("CAPABILITY_UNAVAILABLE", "Cache Storage is unavailable.");
      try {
        const cache = await caches.open(cacheName);
        const expiresAt = policy.maxAgeSeconds ? Date.now() + policy.maxAgeSeconds * 1000 : 0;
        await cache.put(requestFor(namespace, key), new Response(JSON.stringify(value), {
          headers: {
            "content-type": "application/json",
            "x-shell-cache-classification": policy.classification,
            "x-shell-expires-at": String(expiresAt),
          },
        }));
        return contractSuccess(undefined);
      } catch (error) {
        return failure("QUOTA_EXCEEDED", errorMessage(error));
      }
    },
    async invalidate(namespace: string, selector) {
      if (!("caches" in window)) return failure("CAPABILITY_UNAVAILABLE", "Cache Storage is unavailable.");
      try {
        const cache = await caches.open(cacheName);
        if (selector?.tags?.length) return failure("CAPABILITY_UNAVAILABLE", "Tag invalidation is not available in the compatibility facade.");
        if (selector?.key) return contractSuccess(await cache.delete(requestFor(namespace, selector.key)) ? 1 : 0);
        const keys = await cache.keys();
        const namespacePath = `/__shell-contract-cache__/${encodeURIComponent(namespace)}/`;
        const matches = keys.filter((request) => new URL(request.url).pathname.startsWith(namespacePath));
        await Promise.all(matches.map((request) => cache.delete(request)));
        return contractSuccess(matches.length);
      } catch (error) {
        return failure("UNKNOWN", errorMessage(error));
      }
    },
  };
}

function notificationContext(state: BrowserNotificationState): NotificationContext {
  const push = state.browser_push ?? {};
  return {
    available: push.available === true,
    permission: push.permission ?? (typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    ...(asString(push.browser_installation_id) ? { installationId: asString(push.browser_installation_id) } : {}),
    ...(asString(push.subscription_id) ? { subscriptionId: asString(push.subscription_id) } : {}),
    ...(asString(push.reason) ? { reason: asString(push.reason) } : {}),
  };
}

function notificationsApi(): BrowserNotificationApi | null {
  return typeof window === "undefined"
    ? null
    : (window as WindowWithRuntimeServices).__SUNCOAST_BROWSER_NOTIFICATIONS__ ?? null;
}

function createNotificationService(runtimeSignal: AbortSignal): ShellServices["notifications"] {
  return {
    async getContext() {
      const api = notificationsApi();
      return api
        ? contractSuccess(notificationContext(api.getState()))
        : failure("CAPABILITY_UNAVAILABLE", "Browser notification service is not initialized.");
    },
    async requestPermission() {
      const api = notificationsApi();
      if (!api) return failure("CAPABILITY_UNAVAILABLE", "Browser notification service is not initialized.");
      try {
        return contractSuccess(notificationContext(await api.requestPermissionAndRegister()));
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error), true);
      }
    },
    async ensureRegistered() {
      const api = notificationsApi();
      if (!api) return failure("CAPABILITY_UNAVAILABLE", "Browser notification service is not initialized.");
      try {
        return contractSuccess(notificationContext(await api.ensureRegistered()));
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error), true);
      }
    },
    async setBadge(count) {
      const navigatorWithBadge = navigator as Navigator & { setAppBadge?: (value?: number) => Promise<void> };
      if (!navigatorWithBadge.setAppBadge) return failure("CAPABILITY_UNAVAILABLE", "App badges are unavailable.");
      try {
        await navigatorWithBadge.setAppBadge(count);
        return contractSuccess(undefined);
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error));
      }
    },
    async clearBadge() {
      const navigatorWithBadge = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
      if (!navigatorWithBadge.clearAppBadge) return failure("CAPABILITY_UNAVAILABLE", "App badges are unavailable.");
      try {
        await navigatorWithBadge.clearAppBadge();
        return contractSuccess(undefined);
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error));
      }
    },
    subscribe(listener) {
      const api = notificationsApi();
      if (!api) return () => undefined;
      const unsubscribe = api.subscribe((state) => listener(notificationContext(state)));
      runtimeSignal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
  };
}

function networkSnapshot(): NetworkSnapshot {
  const connection = (navigator as Navigator & {
    connection?: { effectiveType?: string; saveData?: boolean };
  }).connection;
  const effective = connection?.effectiveType;
  return {
    online: navigator.onLine,
    ...(effective === "slow-2g" || effective === "2g" || effective === "3g" || effective === "4g"
      ? { effectiveType: effective }
      : {}),
    ...(typeof connection?.saveData === "boolean" ? { saveData: connection.saveData } : {}),
    changedAt: new Date().toISOString(),
  };
}

function deviceSnapshot(): DeviceSnapshot {
  const profile = getRuntimeDeviceProfileSnapshot();
  const width = profile.viewport.width;
  const displayMode = window.matchMedia("(display-mode: standalone)").matches
    ? "standalone"
    : window.matchMedia("(display-mode: minimal-ui)").matches
      ? "minimal-ui"
      : window.matchMedia("(display-mode: fullscreen)").matches
        ? "fullscreen"
        : "browser";
  return {
    formFactor: profile.device.isMobileLikely ? "phone" : width > 0 && width < 1100 ? "tablet" : "desktop",
    displayMode,
    orientation: profile.viewport.orientation,
    pointer: profile.device.hasCoarsePointer ? "coarse" : profile.device.hasFinePointer ? "fine" : "none",
    reducedMotion: profile.device.prefersReducedMotion,
    colorScheme: window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    locale: navigator.language || "en",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  };
}

function publishUpdate(snapshot: UpdateSnapshot): UpdateSnapshot {
  updateState = snapshot;
  updateListeners.forEach((listener) => listener(snapshot));
  return snapshot;
}

function createUpdateService(currentVersion: string, runtimeSignal: AbortSignal): ShellServices["updates"] {
  if (updateState.currentVersion === "unknown") updateState = { ...updateState, currentVersion };
  const check = async (): Promise<ContractResult<UpdateSnapshot>> => {
    if (!("serviceWorker" in navigator)) return failure("CAPABILITY_UNAVAILABLE", "Service workers are unavailable.");
    publishUpdate({ ...updateState, state: "checking", currentVersion });
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) return contractSuccess(publishUpdate({ state: "idle", currentVersion, mandatory: false }));
      await registration.update();
      return contractSuccess(publishUpdate({
        state: registration.waiting ? "ready" : registration.installing ? "downloading" : "idle",
        currentVersion,
        ...(registration.waiting ? { availableVersion: "pending-service-worker" } : {}),
        mandatory: false,
      }));
    } catch (error) {
      publishUpdate({ state: "failed", currentVersion, mandatory: false, errorMessage: errorMessage(error) });
      return failure("SERVICE_UNAVAILABLE", errorMessage(error), true);
    }
  };
  return {
    getSnapshot: () => ({ ...updateState, currentVersion }),
    check,
    prepare: check,
    async activate(options) {
      if (dirtyState.dirty && !options?.force) {
        return failure("CONFLICT", dirtyState.reason || "The application has unsaved work.");
      }
      try {
        publishUpdate({ ...updateState, state: "activating", currentVersion });
        const registration = await navigator.serviceWorker.getRegistration();
        registration?.waiting?.postMessage({ type: "SKIP_WAITING" });
        if (options?.reload !== false) window.location.reload();
        else publishUpdate({ state: "idle", currentVersion, mandatory: false });
        return contractSuccess(undefined);
      } catch (error) {
        publishUpdate({ state: "failed", currentVersion, mandatory: false, errorMessage: errorMessage(error) });
        return failure("SERVICE_UNAVAILABLE", errorMessage(error));
      }
    },
    async defer() {
      publishUpdate({ ...updateState, state: "available", currentVersion });
      return contractSuccess(undefined);
    },
    subscribe(listener) {
      updateListeners.add(listener);
      const unsubscribe = () => updateListeners.delete(listener);
      runtimeSignal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
  };
}

function buildNavigationUrl(target: NavigationTarget): string {
  const url = new URL(target.route || "/", window.location.origin);
  Object.entries(target.params ?? {}).forEach(([name, value]) => {
    url.pathname = url.pathname.replace(`:${name}`, encodeURIComponent(value));
  });
  Object.entries(target.query ?? {}).forEach(([name, value]) => {
    (Array.isArray(value) ? value : [value]).forEach((entry) => url.searchParams.append(name, entry));
  });
  return `${url.pathname}${url.search}${url.hash}`;
}

function createNavigationService(runtimeSignal: AbortSignal): ShellServices["navigation"] {
  return {
    current: currentNavigationTarget,
    async navigate(target, options) {
      try {
        const url = buildNavigationUrl(target);
        if (options?.replace) history.replaceState(target.state ?? null, "", url);
        else history.pushState(target.state ?? null, "", url);
        window.dispatchEvent(new PopStateEvent("popstate", { state: target.state ?? null }));
        return contractSuccess(undefined);
      } catch (error) {
        return failure("INVALID_INPUT", errorMessage(error));
      }
    },
    async back(fallback) {
      if (history.length > 1) history.back();
      else if (fallback) return this.navigate(fallback, { replace: true });
      return contractSuccess(undefined);
    },
    setTitle(title) {
      document.title = title;
    },
    setDirtyState(input) {
      dirtyState = input;
    },
    subscribe(listener) {
      if (navigationListeners.size === 0) window.addEventListener("popstate", notifyNavigationListeners);
      navigationListeners.add(listener);
      const unsubscribe = () => {
        navigationListeners.delete(listener);
        if (navigationListeners.size === 0) window.removeEventListener("popstate", notifyNavigationListeners);
      };
      runtimeSignal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
  };
}

function createServices(input: CreateShellRuntimeV1Input): ShellServices {
  const http = createHttpService(input.signal, input.environment, input.targets);
  const unsubscribeCredentialCache = subscribeToAuthState((state) => {
    if (platformGraphqlCredentialCache?.sourceToken !== state.accessToken) {
      platformGraphqlCredentialCache = null;
    }
  });
  input.signal.addEventListener("abort", unsubscribeCredentialCache, { once: true });
  const telemetry: ShellServices["telemetry"] = {
    event(name, attributes) {
      log.info(name, attributes);
    },
    error(error, context) {
      log.error("module_error", { ...context, message: errorMessage(error) });
    },
    startSpan(name, attributes) {
      const startedAt = performance.now();
      const spanAttributes: JsonObject = { ...(attributes ?? {}) };
      return {
        setAttribute(attributeName, value) {
          spanAttributes[attributeName] = value;
        },
        end(status = "ok") {
          log.info("span_complete", {
            name,
            status,
            durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
            ...spanAttributes,
          });
        },
      };
    },
  };
  const auth: ShellServices["auth"] = {
    getSnapshot: () => toAuthSnapshot(),
    subscribe(listener) {
      const unsubscribe = subscribeToAuthState((state) => listener(toAuthSnapshot(state)));
      input.signal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
    async authorize(request) {
      const snapshot = toAuthSnapshot();
      if (snapshot.status !== "authenticated") {
        return contractSuccess({
          allowed: false,
          reason: snapshot.status === "expired" ? "The authenticated session has expired." : "Authentication is required.",
          obligations: { serverAuthorizationRequired: true },
        });
      }

      const action = request.action.trim().toLowerCase();
      if (!action) {
        return failure("INVALID_INPUT", "Authorization action is required.");
      }

      const roles = new Set(snapshot.roles.map((role) => role.toLowerCase()));
      const permissions = new Set(snapshot.permissions.map((permission) => permission.toLowerCase()));
      const resource = request.resource?.trim().toLowerCase();
      const resourceAction = resource ? `${resource}:${action}` : "";
      let allowed = false;
      let matchedBy = "none";

      if (action.startsWith("role:")) {
        allowed = roles.has(action.slice("role:".length));
        matchedBy = allowed ? "role" : matchedBy;
      } else if (action.startsWith("permission:")) {
        allowed = permissions.has(action.slice("permission:".length)) || permissions.has("*");
        matchedBy = allowed ? "permission" : matchedBy;
      } else if (permissions.has("*") || permissions.has(action) || Boolean(resourceAction && permissions.has(resourceAction))) {
        allowed = true;
        matchedBy = "permission";
      } else if (roles.has(action)) {
        allowed = true;
        matchedBy = "role";
      }

      return contractSuccess({
        allowed,
        reason: allowed
          ? `Matched a client-visible ${matchedBy}.`
          : "No matching client-visible role or permission.",
        obligations: {
          serverAuthorizationRequired: true,
          evaluatedBy: "shell-client-claims",
        },
      });
    },
    async requestSignIn(options) {
      try {
        await getSuncoastAuth().login({ returnTo: options?.returnTo });
        return contractSuccess(undefined);
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error));
      }
    },
    async requestSignOut(options) {
      try {
        await getSuncoastAuth().logout(options);
        return contractSuccess(undefined);
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error));
      }
    },
  };
  const graphql: ShellServices["graphql"] = {
      async execute<TData extends JsonValue = JsonValue, TVariables extends JsonObject = JsonObject>(request: {
        target: string;
        document: string;
        operationName?: string;
        variables?: TVariables;
        idempotencyKey?: string;
        cacheMode?: "default" | "bypass" | "refresh";
        signal?: AbortSignal;
        timeoutMs?: number;
        correlationId?: string;
      }): Promise<ContractResult<GraphqlResponse<TData>>> {
        const result = await http.request<GraphqlResponse<TData>>({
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
      },
  };
  const identity = parseCacheIdentity(asString(rootElement()?.dataset.cacheKey, input.environment.cacheKey));
  const sync = createShellSyncService({
    signal: input.signal,
    app: {
      appId: asString(rootElement()?.dataset.appId, identity.appId),
      siteKey: asString(rootElement()?.dataset.siteKey, identity.siteKey),
      releaseChannel: releaseChannel(asString(rootElement()?.dataset.releaseChannel, identity.channel)),
    },
    moduleKey: input.moduleKey,
    policy: parseShellSyncCapabilityPolicy(input.syncPolicy),
    auth,
    http,
    graphql,
    telemetry,
  });
  return {
    auth,
    http,
    graphql,
    realtime: {
      async subscribe<TPayload extends JsonValue = JsonValue>(): Promise<ContractResult<RealtimeSubscription<TPayload>>> {
        return failure("CAPABILITY_UNAVAILABLE", "Realtime is not enabled in the ShellRuntimeV1 compatibility facade.");
      },
    },
    storage: createStorageService(input),
    cache: createCacheService(input),
    sync,
    events: {
      async publish<TPayload extends JsonValue>(event: EventEnvelope<TPayload>) {
        eventLatest.set(event.type, event);
        window.dispatchEvent(new CustomEvent(`suncoast-contract:${event.type}`, { detail: event }));
        return contractSuccess(undefined, event.correlationId);
      },
      subscribe<TPayload extends JsonValue = JsonValue>(
        type: string,
        listener: (event: EventEnvelope<TPayload>) => void,
        options?: { signal?: AbortSignal; replayLatest?: boolean },
      ) {
        const eventName = `suncoast-contract:${type}`;
        const handler = (event: Event) => listener((event as CustomEvent<EventEnvelope<TPayload>>).detail);
        window.addEventListener(eventName, handler);
        const unsubscribe = () => window.removeEventListener(eventName, handler);
        options?.signal?.addEventListener("abort", unsubscribe, { once: true });
        input.signal.addEventListener("abort", unsubscribe, { once: true });
        if (options?.replayLatest) {
          const latest = eventLatest.get(type);
          if (latest) queueMicrotask(() => listener(latest as EventEnvelope<TPayload>));
        }
        return unsubscribe;
      },
    },
    navigation: createNavigationService(input.signal),
    notifications: createNotificationService(input.signal),
    network: {
      getSnapshot: networkSnapshot,
      subscribe(listener) {
        const notify = () => listener(networkSnapshot());
        window.addEventListener("online", notify);
        window.addEventListener("offline", notify);
        const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
        connection?.addEventListener("change", notify);
        const unsubscribe = () => {
          window.removeEventListener("online", notify);
          window.removeEventListener("offline", notify);
          connection?.removeEventListener("change", notify);
        };
        input.signal.addEventListener("abort", unsubscribe, { once: true });
        return unsubscribe;
      },
    },
    updates: createUpdateService(asString(rootElement()?.dataset.shellBuildVersion, "unknown"), input.signal),
    device: {
      getSnapshot: deviceSnapshot,
      subscribe(listener) {
        const notify = () => listener(deviceSnapshot());
        window.addEventListener("resize", notify, { passive: true });
        window.addEventListener("orientationchange", notify);
        window.addEventListener("suncoast-runtime-device-profile", notify);
        const unsubscribe = () => {
          window.removeEventListener("resize", notify);
          window.removeEventListener("orientationchange", notify);
          window.removeEventListener("suncoast-runtime-device-profile", notify);
        };
        input.signal.addEventListener("abort", unsubscribe, { once: true });
        return unsubscribe;
      },
    },
    telemetry,
  };
}

function capabilities(targets?: Record<string, string>, syncPolicySource?: JsonObject): CapabilityGrant[] {
  const browser = typeof window !== "undefined";
  const syncPolicy = parseShellSyncCapabilityPolicy(syncPolicySource);
  const httpTargets = Array.from(new Set([
    "shell",
    "platform-graphql",
    "module-registry",
    "auth-gateway",
    ...Object.keys(targets ?? {}),
  ])).sort();
  return [
    { name: "auth", available: browser, version: "1.0.0" },
    { name: "cache", available: browser && "caches" in window, version: "1.0.0", limits: { classifications: ["public"] } },
    { name: "device", available: browser, version: "1.0.0" },
    { name: "events", available: browser, version: "1.0.0" },
    {
      name: "graphql",
      available: browser,
      version: "1.0.0",
      limits: {
        targets: ["platform-graphql"],
        credentialOwner: "shell",
        platformGraphqlHasuraExchange: true,
      },
    },
    {
      name: "http",
      available: browser,
      version: "1.0.0",
      limits: { targets: httpTargets, credentialOwner: "shell" },
    },
    { name: "navigation", available: browser, version: "1.0.0" },
    { name: "network", available: browser, version: "1.0.0" },
    { name: "notifications", available: browser && "Notification" in window, version: "1.0.0" },
    { name: "realtime", available: false, version: "1.0.0", reason: "Compatibility facade does not own existing module sockets yet." },
    { name: "storage", available: browser, version: "1.0.0", limits: { backend: "localStorage", migrationPhase: "compatibility" } },
    {
      name: "sync",
      available: shellSyncSupported(),
      version: "1.1.0",
      ...(!shellSyncSupported() ? { reason: "IndexedDB is unavailable in this browser." } : {}),
      limits: {
        allowedOperationTypes: syncPolicy.allowedOperationTypes,
        operationPolicies: syncPolicy.operations,
        maxQueuedOperations: syncPolicy.maxQueuedOperations,
        maxPayloadBytes: syncPolicy.maxPayloadBytes,
        maxResultBytes: syncPolicy.maxResultBytes,
        automaticReplaySafety: ["read", "idempotent-write"],
        destructiveOperations: "foreground-confirmation-only",
        identityChangePolicy: "purge-pending",
        serviceWorkerWakeup: "background-sync-with-online-and-startup-fallback",
      },
    },
    { name: "telemetry", available: browser, version: "1.0.0" },
    { name: "updates", available: browser && "serviceWorker" in navigator, version: "1.0.0" },
  ];
}

export function createShellRuntimeV1(input: CreateShellRuntimeV1Input): ShellRuntimeV1 {
  const root = rootElement();
  const identity = parseCacheIdentity(asString(root?.dataset.cacheKey, input.environment.cacheKey));
  return {
    contract: {
      name: SUNCOAST_SHELL_CONTRACT_NAME,
      version: SUNCOAST_SHELL_CONTRACT_VERSION,
    },
    shell: {
      name: "suncoast-cloudflare-shell",
      version: asString(root?.dataset.shellBuildVersion, "unknown"),
      buildId: asString(root?.dataset.shellBuildStamp, asString(root?.dataset.shellBuildCommit, "unknown")),
      contractVersion: SUNCOAST_SHELL_CONTRACT_VERSION,
    },
    app: {
      appId: asString(root?.dataset.appId, identity.appId),
      siteKey: asString(root?.dataset.siteKey, identity.siteKey),
      releaseChannel: releaseChannel(asString(root?.dataset.releaseChannel, identity.channel)),
      slug: asString(root?.dataset.cmsSlug, identity.slug),
      locale: asString(root?.dataset.cmsResolvedLanguage, asString(root?.dataset.cmsLanguage, identity.locale)),
    },
    module: {
      moduleKey: input.moduleKey,
      moduleVersion: input.moduleVersion,
      instanceId: input.instanceId,
    },
    capabilities: capabilities(input.targets, input.syncPolicy),
    services: createServices(input),
    signal: input.signal,
  };
}
