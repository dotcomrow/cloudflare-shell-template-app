"use client";

import {
  SUNCOAST_SHELL_CONTRACT_NAME,
  SUNCOAST_SHELL_CONTRACT_VERSION,
  contractFailure,
  contractSuccess,
} from "@dotcomrow/shell-contract";
import type {
  AuthSnapshot,
  BrowserNotificationAction,
  BrowserNotificationInteraction,
  BrowserNotificationMessage,
  CapabilityGrant,
  ContractCallOptions,
  ContractErrorCode,
  ContractResult,
  DeviceSnapshot,
  EventEnvelope,
  HttpBody,
  HttpRequest,
  HttpResponse,
  JsonObject,
  JsonValue,
  NavigationTarget,
  NetworkSnapshot,
  NotificationContext,
  ShellRuntimeV1,
  ShellServices,
} from "@dotcomrow/shell-contract";
import {
  getAuthState,
  getRuntimeDeviceProfileSnapshot,
  getSuncoastAuth,
  subscribeToAuthState,
} from "@lib/auth/runtime";
import { createKeyedRequestCoalescer } from "@lib/auth/request-coalescer";
import type { AuthState } from "@lib/auth/types";
import { createClientLogger } from "@lib/cms/logging";
import {
  getBrowserNotificationRuntime,
  type BrowserNotificationRuntimeState,
} from "@lib/notifications/browser-runtime";
import {
  createShellSyncService,
  parseShellSyncCapabilityPolicy,
  shellSyncSupported,
} from "./shell-sync-service";
import {
  createShellCacheService,
  shellCacheSupported,
} from "./shell-cache-service";
import {
  createShellStorageService,
  shellStorageSupported,
} from "./shell-storage-service";
import {
  createShellUpdateService,
  shellUpdateSupported,
} from "./shell-update-service";
import {
  createShellRealtimeService,
  parseShellRealtimeCapabilityPolicy,
  shellRealtimeSupported,
} from "./shell-realtime-service";
import {
  createShellGraphqlTransport,
  type ShellGraphqlTransport,
} from "./shell-graphql-transport";
import {
  acquireSharedShellGraphqlTransport,
  registerSharedShellGraphqlTransport,
} from "./shared-shell-graphql-transport";
import {
  createShellOperationService,
  parseShellOperationsCapabilityPolicy,
  shellOperationsSupported,
} from "./shell-operation-service";
import {
  getShellUpdateBlockingReason,
  setShellDirtyState,
} from "./shell-dirty-state";
import { createShellToastService } from "./shell-toast-service";
import { createShellPreferencesService } from "./shell-preferences-service";
import { buildShellHttpTargetUrl } from "./shell-http-target-bindings";
import type { ShellHttpCredentialMode } from "./shell-http-target-bindings";

type LegacyEnvironment = {
  cacheKey?: string;
  contentHash?: string;
  source?: string;
  graphql?: {
    httpUrl?: string;
    wsUrl?: string;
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
  /** Credential strategy for each host-resolved target. Defaults to the login session. */
  targetCredentialModes?: Record<string, ShellHttpCredentialMode>;
  /** Manifest-declared synchronization limits and operation allowlist. */
  syncPolicy?: JsonObject;
  /** Manifest-declared durable server-operation routes, schemas, and safety limits. */
  operationsPolicy?: JsonObject;
  /** Manifest-declared realtime targets, transports, channels, and connection limits. */
  realtimePolicy?: JsonObject;
};

export type InstallShellGraphqlTransportHostInput = {
  signal: AbortSignal;
  environment: LegacyEnvironment;
};

const log = createClientLogger("shell-runtime-v1");
const eventLatest = new Map<string, EventEnvelope>();
const navigationListeners = new Set<(target: NavigationTarget) => void>();
const notifyNavigationListeners = () => {
  const target = currentNavigationTarget();
  navigationListeners.forEach((listener) => listener(target));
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
const platformGraphqlCredentialRequestCoalescer = createKeyedRequestCoalescer<string>();
let platformGraphqlCredentialSourceToken = "";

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
  const stableSubject = asString(
    state.profile?.suncoast_identity_id ??
    claims.suncoast_identity_id ??
    state.profile?.sub ??
    claims.sub,
  );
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
    ...(stableSubject ? { subject: stableSubject } : {}),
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
  if (target === "shell") return window.location.origin;
  if (target === "platform-graphql") {
    return asString(environment.graphql?.httpUrl) || asString(rootElement()?.dataset.graphqlHttpUrl);
  }
  if (target === "module-registry") return "";
  if (target === "auth-gateway") return asString(getSuncoastAuth().config.gatewayUrl);
  return "";
}

function targetWebSocketUrl(
  target: string,
  environment: LegacyEnvironment,
  targets?: Record<string, string>,
): string {
  if (typeof window === "undefined") return "";
  if (target === "platform-graphql") {
    const configured = asString(environment.graphql?.wsUrl)
      || asString(rootElement()?.dataset.graphqlWsUrl);
    if (configured) return configured;
  }
  const baseUrl = targetBaseUrl(target, environment, targets);
  if (!baseUrl) return "";
  try {
    const url = new URL(baseUrl, window.location.origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return url.toString();
  } catch {
    return "";
  }
}

function browserSubscriptionWebSocketUrl(endpoint: string): string {
  if (!endpoint) return "";
  try {
    const url = new URL(endpoint, window.location.origin);
    url.searchParams.set("shell_lane", "browser-subscriptions");
    return url.toString();
  } catch {
    return "";
  }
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

function isUpstreamAuthenticationFailure(payload: unknown): boolean {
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

export async function platformGraphqlAccessToken(
  signal: AbortSignal,
): Promise<string> {
  signal.throwIfAborted();
  const auth = getSuncoastAuth();
  await auth.ensureFreshToken(30);
  signal.throwIfAborted();
  const sourceToken = auth.getAccessToken();

  if (!sourceToken) {
    platformGraphqlCredentialCache = null;
    platformGraphqlCredentialRequestCoalescer.clear();
    platformGraphqlCredentialSourceToken = "";
    return "";
  }
  if (platformGraphqlCredentialSourceToken !== sourceToken) {
    platformGraphqlCredentialCache = null;
    platformGraphqlCredentialRequestCoalescer.clear();
    platformGraphqlCredentialSourceToken = sourceToken;
  }
  if (tokenContainsHasuraClaims(sourceToken)) {
    platformGraphqlCredentialCache = null;
    platformGraphqlCredentialRequestCoalescer.clear();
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

  const requestKey = `${exchangeUrl}\n${appSlug}\n${sourceToken}`;
  return platformGraphqlCredentialRequestCoalescer.run(requestKey, async () => {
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

    if (getAuthState().accessToken === sourceToken) {
      platformGraphqlCredentialCache = {
        sourceToken,
        exchangeUrl,
        appSlug,
        accessToken: exchangedToken,
        expiresAt,
      };
    }
    log.info("graphql_credential_exchange_success", { target: "platform-graphql", appSlug });
    return exchangedToken;
  });
}

async function targetAccessToken(
  target: string,
  signal: AbortSignal,
  credentialModes?: Record<string, ShellHttpCredentialMode>,
): Promise<string> {
  const mode = credentialModes?.[target] ?? (target === "platform-graphql" ? "platform-graphql" : "session");
  if (mode === "platform-graphql") return platformGraphqlAccessToken(signal);
  const auth = getSuncoastAuth();
  await auth.ensureFreshToken(30);
  return auth.getAccessToken();
}

function createHttpService(
  runtimeSignal: AbortSignal,
  environment: LegacyEnvironment,
  targets?: Record<string, string>,
  credentialModes?: Record<string, ShellHttpCredentialMode>,
): ShellServices["http"] {
  return {
    async request<T = JsonValue>(request: HttpRequest): Promise<ContractResult<HttpResponse<T>>> {
      const baseUrl = targetBaseUrl(request.target, environment, targets);
      if (!baseUrl) {
        return failure("NOT_FOUND", `Unknown or unconfigured HTTP target: ${request.target}`);
      }
      const url = buildShellHttpTargetUrl(baseUrl, request.path, request.query, window.location.origin);
      const linked = linkedSignal(runtimeSignal, request);
      try {
        const baseHeaders = new Headers(request.headers);
        baseHeaders.delete("authorization");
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
            cache: accessToken || request.cacheMode === "bypass" || request.cacheMode === "refresh"
              ? "no-store"
              : "default",
            signal: linked.signal,
          });
          return { response, data: await parseResponseBody(response) };
        };

        const credentialMode = credentialModes?.[request.target]
          ?? (request.target === "platform-graphql" ? "platform-graphql" : "session");
        const accessToken = await targetAccessToken(request.target, linked.signal, credentialModes);
        let attempt = await execute(accessToken);
        if (
          credentialMode === "session-then-platform-graphql"
          && attempt.response.status === 401
          && isUpstreamAuthenticationFailure(attempt.data)
        ) {
          const exchangedToken = await platformGraphqlAccessToken(linked.signal);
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

function createRuntimeGraphqlTransport(input: {
  signal: AbortSignal;
  http: ShellServices["http"];
  environment: LegacyEnvironment;
  targets?: Record<string, string>;
  targetCredentialModes?: Record<string, ShellHttpCredentialMode>;
  platformOnly: boolean;
  platformEndpoint?: string;
  reportEvent(name: string, attributes: JsonObject): void;
}): ShellGraphqlTransport {
  return createShellGraphqlTransport({
    signal: input.signal,
    http: input.http,
    resolveWebSocketUrl: (target) => {
      if (input.platformOnly && target !== "platform-graphql") return "";
      if (target === "platform-graphql" && input.platformEndpoint) {
        return input.platformEndpoint;
      }
      return targetWebSocketUrl(target, input.environment, input.targets);
    },
    resolveAccessToken: (target, requestSignal) => targetAccessToken(
      target,
      requestSignal,
      input.targetCredentialModes,
    ),
    invalidateAccessToken: (target) => {
      if (target === "platform-graphql") {
        platformGraphqlCredentialCache = null;
        platformGraphqlCredentialRequestCoalescer.clear();
      }
    },
    reportEvent: input.reportEvent,
    subscribeCredentialChanges: (listener) => {
      let initialized = false;
      let credential = "";
      return subscribeToAuthState((state) => {
        const snapshot = toAuthSnapshot(state);
        const nextCredential = `${snapshot.status}:${snapshot.subject ?? ""}:${state.accessToken}`;
        if (!initialized) {
          initialized = true;
          credential = nextCredential;
        } else if (credential !== nextCredential) {
          credential = nextCredential;
          listener();
        }
      });
    },
  });
}

/**
 * Keeps the two platform GraphQL lanes alive for the shell page itself.
 * CMS modules acquire the same pool keys, but they are consumers rather than
 * owners of the shell-wide transport lifecycle.
 */
export function installShellGraphqlTransportHost(
  input: InstallShellGraphqlTransportHostInput,
): void {
  const platformEndpoint = targetWebSocketUrl(
    "platform-graphql",
    input.environment,
  );
  const createPlatformTransport = (
    signal: AbortSignal,
    endpoint = platformEndpoint,
  ) => createRuntimeGraphqlTransport({
    signal,
    http: createHttpService(signal, input.environment),
    environment: input.environment,
    platformOnly: true,
    platformEndpoint: endpoint,
    reportEvent: (name, attributes) => log.info(
      `shell.graphql_websocket.${name}`,
      attributes,
    ),
  });

  acquireSharedShellGraphqlTransport(
    `platform-graphql-general\n${platformEndpoint}`,
    input.signal,
    createPlatformTransport,
  );
  const browserNotifications = acquireSharedShellGraphqlTransport(
    `platform-graphql-browser-subscriptions\n${browserSubscriptionWebSocketUrl(platformEndpoint)}`,
    input.signal,
    (signal) => createPlatformTransport(
      signal,
      browserSubscriptionWebSocketUrl(platformEndpoint),
    ),
  );
  registerSharedShellGraphqlTransport(
    browserNotifications.sharedTransport,
    { signal: input.signal, priority: 1_000 },
  );
}

function notificationContext(
  state: BrowserNotificationRuntimeState,
  enrollment?: ReturnType<NonNullable<ReturnType<typeof getBrowserNotificationRuntime>>["getEnrollment"]>,
): NotificationContext {
  const push = state.browser_push;
  return {
    available: push.available === true,
    permission: push.permission ?? (typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    ...(asString(push.browser_installation_id) ? { installationId: asString(push.browser_installation_id) } : {}),
    ...(asString(push.subscription_id) ? { subscriptionId: asString(push.subscription_id) } : {}),
    ...(asString(push.reason) ? { reason: asString(push.reason) } : {}),
    ...(asString(enrollment?.email) ? { email: asString(enrollment?.email) } : {}),
    ...(asString(enrollment?.emailValidationId) ? { emailValidationId: asString(enrollment?.emailValidationId) } : {}),
    ...(enrollment?.emailValidationStatus ? { emailValidationStatus: enrollment.emailValidationStatus } : {}),
    ...(typeof enrollment?.routineNotificationsEnabled === "boolean"
      ? { routineNotificationsEnabled: enrollment.routineNotificationsEnabled }
      : {}),
  };
}

function browserNotificationActions(value: unknown): BrowserNotificationAction[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 3).flatMap((candidate) => {
    const action = asRecord(candidate);
    const id = asString(action.id);
    const label = asString(action.label);
    if (!id || !label) return [];
    return [{
      id,
      label,
      ...(asString(action.url) ? { url: asString(action.url) } : {}),
      ...(asString(action.iconUrl) ? { iconUrl: asString(action.iconUrl) } : {}),
    }];
  });
}

function browserNotificationMessage(value: unknown): BrowserNotificationMessage | null {
  const candidate = asRecord(value);
  const title = asString(candidate.title);
  if (!title) return null;
  const tone = asString(candidate.tone);
  return {
    ...(asString(candidate.id) ? { id: asString(candidate.id) } : {}),
    source: asString(candidate.source) || "platform_notification",
    title,
    ...(asString(candidate.body) ? { body: asString(candidate.body) } : {}),
    ...(asString(candidate.url) ? { url: asString(candidate.url) } : {}),
    ...(asString(candidate.iconUrl) ? { iconUrl: asString(candidate.iconUrl) } : {}),
    ...(asString(candidate.badgeUrl) ? { badgeUrl: asString(candidate.badgeUrl) } : {}),
    ...(asString(candidate.imageUrl) ? { imageUrl: asString(candidate.imageUrl) } : {}),
    ...(asString(candidate.tag) ? { tag: asString(candidate.tag) } : {}),
    ...(tone === "neutral" || tone === "info" || tone === "success" || tone === "warning" || tone === "error"
      ? { tone }
      : {}),
    actions: browserNotificationActions(candidate.actions),
    data: toJsonValue(candidate.data) as JsonObject,
    receivedAt: asString(candidate.receivedAt) || new Date().toISOString(),
  };
}

function subscribeToNotificationWorkerMessage<T>(
  type: string,
  runtimeSignal: AbortSignal,
  convert: (value: unknown) => T | null,
  listener: (value: T) => void,
): () => void {
  if (!("serviceWorker" in navigator)) return () => undefined;
  const handleMessage = (event: MessageEvent) => {
    const envelope = asRecord(event.data);
    if (envelope.type !== type) return;
    const converted = convert(type.endsWith("interaction") ? envelope.interaction : envelope.notification);
    if (converted) listener(converted);
  };
  navigator.serviceWorker.addEventListener("message", handleMessage);
  const unsubscribe = () => navigator.serviceWorker.removeEventListener("message", handleMessage);
  runtimeSignal.addEventListener("abort", unsubscribe, { once: true });
  return unsubscribe;
}

function createNotificationService(runtimeSignal: AbortSignal): ShellServices["notifications"] {
  return {
    async getContext() {
      const api = getBrowserNotificationRuntime();
      return api
        ? contractSuccess(notificationContext(api.getState(), api.getEnrollment()))
        : failure("CAPABILITY_UNAVAILABLE", "Browser notification service is not initialized.");
    },
    async requestPermission() {
      const api = getBrowserNotificationRuntime();
      if (!api) return failure("CAPABILITY_UNAVAILABLE", "Browser notification service is not initialized.");
      try {
        return contractSuccess(notificationContext(await api.requestPermissionAndRegister(), api.getEnrollment()));
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error), true);
      }
    },
    async ensureRegistered() {
      const api = getBrowserNotificationRuntime();
      if (!api) return failure("CAPABILITY_UNAVAILABLE", "Browser notification service is not initialized.");
      try {
        return contractSuccess(notificationContext(await api.ensureRegistered(), api.getEnrollment()));
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error), true);
      }
    },
    async enroll(input) {
      const api = getBrowserNotificationRuntime();
      if (!api) return failure("CAPABILITY_UNAVAILABLE", "Browser notification service is not initialized.");
      try {
        return contractSuccess(notificationContext(await api.enroll(input), api.getEnrollment()));
      } catch (error) {
        return failure("SERVICE_UNAVAILABLE", errorMessage(error), true);
      }
    },
    async setRoutineNotificationsEnabled(enabled) {
      const api = getBrowserNotificationRuntime();
      if (!api) return failure("CAPABILITY_UNAVAILABLE", "Browser notification service is not initialized.");
      try {
        return contractSuccess(notificationContext(
          await api.setRoutineNotificationsEnabled(enabled),
          api.getEnrollment(),
        ));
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
      const api = getBrowserNotificationRuntime();
      if (!api) return () => undefined;
      const unsubscribe = api.subscribe((state) => listener(notificationContext(state, api.getEnrollment())));
      runtimeSignal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
    getPresentationCapabilities() {
      const notificationConstructor = typeof Notification === "undefined"
        ? undefined
        : Notification as typeof Notification & { maxActions?: number };
      const maximumNativeActions = typeof notificationConstructor?.maxActions === "number"
        ? Math.max(0, Math.floor(notificationConstructor.maxActions))
        : 0;
      return {
        maximumNativeActions,
        maximumContractActions: 3,
        nativeActions: "best-effort",
        largeImage: "best-effort",
        foregroundPresentation: "toast",
      };
    },
    subscribeReceived(listener) {
      return subscribeToNotificationWorkerMessage(
        "suncoast-shell:notification-received",
        runtimeSignal,
        browserNotificationMessage,
        listener,
      );
    },
    subscribeInteraction(listener) {
      return subscribeToNotificationWorkerMessage(
        "suncoast-shell:notification-interaction",
        runtimeSignal,
        (value): BrowserNotificationInteraction | null => {
          const candidate = asRecord(value);
          const notification = browserNotificationMessage(candidate.notification);
          if (!notification) return null;
          const kind = candidate.kind === "action" ? "action" : "body";
          return {
            notification,
            kind,
            ...(asString(candidate.actionId) ? { actionId: asString(candidate.actionId) } : {}),
            ...(asString(candidate.targetUrl) ? { targetUrl: asString(candidate.targetUrl) } : {}),
            occurredAt: asString(candidate.occurredAt) || new Date().toISOString(),
          };
        },
        listener,
      );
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
      setShellDirtyState(input);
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
  const http = createHttpService(
    input.signal,
    input.environment,
    input.targets,
    input.targetCredentialModes,
  );
  const unsubscribeCredentialCache = subscribeToAuthState((state) => {
    if (platformGraphqlCredentialSourceToken !== state.accessToken) {
      platformGraphqlCredentialCache = null;
      platformGraphqlCredentialRequestCoalescer.clear();
      platformGraphqlCredentialSourceToken = state.accessToken;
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
  const createGraphqlTransport = (
    signal: AbortSignal,
    transportHttp: ShellServices["http"],
    platformOnly: boolean,
  ) => createRuntimeGraphqlTransport({
    signal,
    http: transportHttp,
    environment: input.environment,
    targets: input.targets,
    targetCredentialModes: input.targetCredentialModes,
    platformOnly,
    reportEvent: (name, attributes) => telemetry.event(
      `shell.graphql_websocket.${name}`,
      attributes,
    ),
  });
  const localGraphql = createGraphqlTransport(input.signal, http, false);
  const platformEndpoint = targetWebSocketUrl(
    "platform-graphql",
    input.environment,
    input.targets,
  );
  const pooledPlatform = acquireSharedShellGraphqlTransport(
    `platform-graphql-general\n${platformEndpoint}`,
    input.signal,
    (signal) => createGraphqlTransport(
      signal,
      createHttpService(
        signal,
        input.environment,
        input.targets,
        input.targetCredentialModes,
      ),
      true,
    ),
  );
  const pooledBrowserNotifications = acquireSharedShellGraphqlTransport(
    `platform-graphql-browser-subscriptions\n${browserSubscriptionWebSocketUrl(platformEndpoint)}`,
    input.signal,
    (signal) => createRuntimeGraphqlTransport({
      signal,
      http: createHttpService(
        signal,
        input.environment,
        input.targets,
        input.targetCredentialModes,
      ),
      environment: input.environment,
      targets: input.targets,
      targetCredentialModes: input.targetCredentialModes,
      platformOnly: true,
      platformEndpoint: browserSubscriptionWebSocketUrl(platformEndpoint),
      reportEvent: (name, attributes) => telemetry.event(
        `shell.graphql_websocket.${name}`,
        attributes,
      ),
    }),
  );
  const graphql: ShellGraphqlTransport = {
    execute(request) {
      return request.target === "platform-graphql"
        ? pooledPlatform.transport.execute(request)
        : localGraphql.execute(request);
    },
    subscribe(request) {
      return request.target === "platform-graphql"
        ? pooledPlatform.transport.subscribe(request)
        : localGraphql.subscribe(request);
    },
    refreshConnectionContext() {
      pooledPlatform.transport.refreshConnectionContext();
      localGraphql.refreshConnectionContext();
    },
  };
  // Browser-subscription reconciliation has a dedicated shared lane. Its
  // HttpOnly proof-cookie refreshes must not replace the general MFE socket.
  const unregisterSharedGraphql = registerSharedShellGraphqlTransport(
    pooledBrowserNotifications.sharedTransport,
    {
      signal: input.signal,
      priority: input.operationsPolicy || input.realtimePolicy ? 100 : 0,
    },
  );
  input.signal.addEventListener("abort", unregisterSharedGraphql, { once: true });
  const root = rootElement();
  const identity = parseCacheIdentity(asString(root?.dataset.cacheKey, input.environment.cacheKey));
  const appId = asString(root?.dataset.appId, identity.appId);
  const siteKey = asString(root?.dataset.siteKey, identity.siteKey);
  const channel = releaseChannel(asString(root?.dataset.releaseChannel, identity.channel));
  const locale = asString(root?.dataset.cmsResolvedLanguage, asString(root?.dataset.cmsLanguage, identity.locale));
  const sync = createShellSyncService({
    signal: input.signal,
    app: {
      appId,
      siteKey,
      releaseChannel: channel,
    },
    moduleKey: input.moduleKey,
    policy: parseShellSyncCapabilityPolicy(input.syncPolicy),
    auth,
    http,
    graphql,
    telemetry,
  });
  const operationsPolicy = parseShellOperationsCapabilityPolicy(input.operationsPolicy);
  const operations = createShellOperationService({
    signal: input.signal,
    policy: operationsPolicy,
    app: {
      appId,
      siteKey,
      releaseChannel: channel,
    },
    moduleKey: input.moduleKey,
    auth,
    graphql,
    graphqlTransport: graphql,
  });
  const realtimePolicy = parseShellRealtimeCapabilityPolicy(input.realtimePolicy);
  return {
    auth,
    http,
    graphql,
    preferences: createShellPreferencesService({
      signal: input.signal,
      auth,
      graphql,
    }),
    realtime: createShellRealtimeService({
      signal: input.signal,
      policy: realtimePolicy,
      resolveTargetBaseUrl: (target) => targetBaseUrl(target, input.environment, input.targets),
      graphqlTransport: graphql,
    }),
    operations,
    storage: createShellStorageService({
      signal: input.signal,
      scope: {
        appId,
        siteKey,
        releaseChannel: channel,
        moduleKey: input.moduleKey,
        instanceId: input.instanceId,
      },
      getSubject: () => toAuthSnapshot().subject ?? "anonymous",
      subscribeSubject: (listener) => subscribeToAuthState((state) => {
        listener(toAuthSnapshot(state).subject ?? "anonymous");
      }),
    }),
    cache: createShellCacheService({
      signal: input.signal,
      scope: {
        appId,
        siteKey,
        releaseChannel: channel,
        locale,
        moduleKey: input.moduleKey,
      },
      getAuthSnapshot: () => toAuthSnapshot(),
      subscribeAuth: (listener) => subscribeToAuthState((state) => listener(toAuthSnapshot(state))),
    }),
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
    toasts: createShellToastService({
      ownerId: `${input.moduleKey}:${input.instanceId}`,
      signal: input.signal,
    }),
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
    updates: createShellUpdateService({
      currentVersion: asString(rootElement()?.dataset.shellBuildVersion, "unknown"),
      signal: input.signal,
      getBlockingReason: getShellUpdateBlockingReason,
    }),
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

function capabilities(
  targets?: Record<string, string>,
  syncPolicySource?: JsonObject,
  operationsPolicySource?: JsonObject,
  realtimePolicySource?: JsonObject,
): CapabilityGrant[] {
  const browser = typeof window !== "undefined";
  const syncPolicy = parseShellSyncCapabilityPolicy(syncPolicySource);
  const operationsPolicy = parseShellOperationsCapabilityPolicy(operationsPolicySource);
  const realtimePolicy = parseShellRealtimeCapabilityPolicy(realtimePolicySource);
  const httpTargets = Array.from(new Set([
    "shell",
    "platform-graphql",
    "module-registry",
    "auth-gateway",
    ...Object.keys(targets ?? {}),
  ])).sort();
  return [
    { name: "auth", available: browser, version: "1.0.0" },
    {
      name: "cache",
      available: shellCacheSupported(),
      version: "1.1.0",
      ...(!shellCacheSupported() ? { reason: "Cache Storage is unavailable in this browser." } : {}),
      limits: {
        classifications: ["public", "private"],
        sensitiveData: "network-only",
        privateScope: ["app", "site", "channel", "locale", "module", "tenant", "user", "session"],
        identityChangePolicy: "purge-private",
        eviction: "least-recently-used",
        defaultMaxEntriesPerNamespace: 250,
        maxEntriesPerNamespace: 1000,
        tagInvalidation: true,
      },
    },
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
    {
      name: "preferences",
      available: browser,
      version: "1.0.0",
      limits: {
        backend: "user-preferences-service",
        transport: "platform-graphql",
        credentialOwner: "shell",
        identityClaim: "suncoast_identity_id",
        identityFormat: "provider:subject",
        userIdInput: false,
        jsonPointerUpdates: true,
      },
    },
    {
      name: "toasts",
      available: browser,
      version: "1.0.0",
      limits: {
        placement: "lower-right",
        tones: ["neutral", "info", "success", "warning", "error"],
        maxVisibleGlobal: 5,
        maxVisiblePerModuleInstance: 3,
        maxActionsPerToast: 3,
        maxSubjectLength: 120,
        maxBodyLength: 1000,
        minDurationMs: 1000,
        maxDurationMs: 60000,
        content: "plain-text-only",
        ownerCleanup: "module-signal-abort",
      },
    },
    {
      name: "operations",
      available: shellOperationsSupported(operationsPolicy),
      version: "1.0.0",
      ...(!shellOperationsSupported(operationsPolicy) ? {
        reason: operationsPolicy.operations.length === 0
          ? "The module manifest does not declare an allowed durable operation."
          : "The durable operation ingress is not fully configured.",
      } : {}),
      limits: {
        target: operationsPolicy.target,
        realtimeTarget: operationsPolicy.realtimeTarget,
        operations: operationsPolicy.operations,
        maxOutstandingOperations: operationsPolicy.maxOutstandingOperations,
        maxPayloadBytes: operationsPolicy.maxPayloadBytes,
        maxResultBytes: operationsPolicy.maxResultBytes,
        credentialOwner: "shell",
        routing: "manifest-declared-handler-and-operation",
      },
    },
    {
      name: "realtime",
      available: shellRealtimeSupported(realtimePolicy),
      version: "1.0.0",
      ...(!shellRealtimeSupported(realtimePolicy) ? {
        reason: realtimePolicy.subscriptions.length === 0
          ? "The module manifest does not declare an allowed realtime subscription."
          : "The declared realtime transport is unavailable in this browser.",
      } : {}),
      limits: {
        subscriptions: realtimePolicy.subscriptions,
        maxSubscriptions: realtimePolicy.maxSubscriptions,
        maxPayloadBytes: realtimePolicy.maxPayloadBytes,
        reconnect: realtimePolicy.reconnect,
        credentialOwner: "shell",
      },
    },
    {
      name: "storage",
      available: shellStorageSupported(),
      version: "1.0.0",
      ...(!shellStorageSupported() ? { reason: "IndexedDB is unavailable in this browser." } : {}),
      limits: {
        backend: "indexedDB",
        transactional: true,
        legacyImport: "localStorage-one-way",
        sensitivePersistence: false,
      },
    },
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
    {
      name: "updates",
      available: shellUpdateSupported(),
      version: "1.1.0",
      ...(!shellUpdateSupported() ? { reason: "Service workers are unavailable in this browser." } : {}),
      limits: {
        activation: "prepared-worker-only",
        dirtyStatePolicy: "block-unless-forced",
        deferral: "session-or-explicit-future-time",
        coordination: "broadcast-channel",
        discovery: "startup-online-and-foreground",
      },
    },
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
    capabilities: capabilities(input.targets, input.syncPolicy, input.operationsPolicy, input.realtimePolicy),
    services: createServices(input),
    signal: input.signal,
  };
}
