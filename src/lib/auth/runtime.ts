"use client";

import type {
  AuthCallbackResult,
  AuthLoginOptions,
  AuthLogoutOptions,
  AuthProfile,
  AuthRuntimeConfig,
  AuthState,
  AuthStateListener,
  AuthTokenResponse,
  SuncoastAuthApi,
} from "./types";
import {
  createClientLogger,
  summarizeAuthConfigForLog,
  summarizeAuthStateForLog,
  summarizeTokenForLog,
  summarizeUrlForLog,
} from "@lib/cms/logging";

const STORAGE_KEY_ACCESS_TOKEN = "suncoast.auth.access_token";
const STORAGE_KEY_REFRESH_TOKEN = "suncoast.auth.refresh_token";
const STORAGE_KEY_ID_TOKEN = "suncoast.auth.id_token";
const STORAGE_KEY_EXPIRES_AT = "suncoast.auth.expires_at";
const STORAGE_KEY_PROFILE = "suncoast.auth.profile";

const SESSION_KEY_PKCE_VERIFIER = "suncoast.auth.pkce_verifier";
const SESSION_KEY_OAUTH_STATE = "suncoast.auth.oauth_state";
const SESSION_KEY_RETURN_TO = "suncoast.auth.return_to";

const AUTH_STATE_EVENT = "suncoast-auth-state";
const AUTH_TOKEN_EVENT = "suncoast-auth-token";
const AUTH_LOGOUT_EVENT = "auth-logout";
const AUTH_LOGOUT_EVENT_LEGACY = "suncoast-auth-logout";
const DEFAULT_SCOPE = "openid profile email";
const DEFAULT_CALLBACK_PATH = "/auth/callback";
const DEFAULT_GATEWAY_CODE_PARAM = "gateway_code";
const DEFAULT_GATEWAY_START_PATH = "/start";
const DEFAULT_GATEWAY_EXCHANGE_PATH = "/v1/auth/exchange";
const EXPIRY_SAFETY_MS = 20_000;
const SHARED_AUTH_COOKIE_NAME = "suncoast_auth_present";
const SHARED_AUTH_COOKIE_DOMAIN = ".suncoast.systems";
const SHARED_AUTH_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

type RuntimeAuthSnapshot = {
  isLoggedIn: boolean;
  status: AuthState["status"];
  accessToken: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number | null;
  profile: AuthProfile | null;
  user: AuthProfile | null;
};

type AuthStore = {
  config: AuthRuntimeConfig;
  state: AuthState;
  listeners: Set<AuthStateListener>;
  refreshPromise: Promise<boolean> | null;
};

type WindowWithSuncoast = Window & {
  __SUNCOAST_AUTH__?: SuncoastAuthApi;
  __SUNCOAST_RUNTIME__?: {
    auth?: RuntimeAuthSnapshot;
    [key: string]: unknown;
  };
};

const defaultState: AuthState = {
  status: "idle",
  isAuthenticated: false,
  accessToken: "",
  idToken: "",
  refreshToken: "",
  expiresAt: null,
  profile: null,
  error: null,
};

let authStore: AuthStore | null = null;
const log = createClientLogger("auth-runtime");

function asNonEmptyString(value: string | undefined | null): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim();
}

function asBoolean(value: string | undefined, fallback: boolean): boolean {
  if (!value) {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function asNumber(value: string | undefined): number | null {
  if (!value) {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return Math.floor(parsed);
}

function normalizeConfig(config: Partial<AuthRuntimeConfig> | undefined): AuthRuntimeConfig {
  const enabled =
    typeof config?.enabled === "boolean"
      ? config.enabled
      : asBoolean(undefined, false);
  return {
    enabled,
    clientId: asNonEmptyString(config?.clientId),
    scope: asNonEmptyString(config?.scope) || DEFAULT_SCOPE,
    authorizationUrl: asNonEmptyString(config?.authorizationUrl) || undefined,
    tokenUrl: asNonEmptyString(config?.tokenUrl) || undefined,
    userInfoUrl: asNonEmptyString(config?.userInfoUrl) || undefined,
    logoutUrl: asNonEmptyString(config?.logoutUrl) || undefined,
    profileReferrer: asNonEmptyString(config?.profileReferrer) || undefined,
    profileReferrerUriExternal: asNonEmptyString(config?.profileReferrerUriExternal) || undefined,
    profileReferrerUriInternal: asNonEmptyString(config?.profileReferrerUriInternal) || undefined,
    gatewayUrl: asNonEmptyString(config?.gatewayUrl) || undefined,
    gatewayAppSlug: asNonEmptyString(config?.gatewayAppSlug) || undefined,
    gatewayCodeParam: asNonEmptyString(config?.gatewayCodeParam) || undefined,
    gatewayStartPath: asNonEmptyString(config?.gatewayStartPath) || undefined,
    gatewayExchangePath: asNonEmptyString(config?.gatewayExchangePath) || undefined,
    audience: asNonEmptyString(config?.audience) || undefined,
    redirectUri: asNonEmptyString(config?.redirectUri) || undefined,
    postLogoutRedirectUri: asNonEmptyString(config?.postLogoutRedirectUri) || undefined,
  };
}

function readConfigFromDom(): Partial<AuthRuntimeConfig> {
  if (typeof document === "undefined") {
    return {};
  }

  const root = document.getElementById("cms-root");
  if (!root) {
    return {};
  }

  const enabledRaw = root.dataset.authEnabled;
  const enabled =
    typeof enabledRaw === "string" && enabledRaw.trim().length > 0
      ? asBoolean(enabledRaw, false)
      : undefined;

  return {
    ...(typeof enabled === "boolean" ? { enabled } : {}),
    clientId: root.dataset.authClientId,
    scope: root.dataset.authScope,
    audience: root.dataset.authAudience,
    gatewayUrl: root.dataset.authGatewayUrl,
    gatewayAppSlug: root.dataset.authGatewayAppSlug,
    gatewayCodeParam: root.dataset.authGatewayCodeParam,
    gatewayStartPath: root.dataset.authGatewayStartPath,
    gatewayExchangePath: root.dataset.authGatewayExchangePath,
    authorizationUrl: root.dataset.authAuthorizationUrl,
    tokenUrl: root.dataset.authTokenUrl,
    userInfoUrl: root.dataset.authUserInfoUrl,
    logoutUrl: root.dataset.authLogoutUrl,
    profileReferrer: root.dataset.authProfileReferrer,
    profileReferrerUriExternal: root.dataset.authProfileReferrerUriExternal,
    profileReferrerUriInternal: root.dataset.authProfileReferrerUriInternal,
    redirectUri: root.dataset.authRedirectUri,
    postLogoutRedirectUri: root.dataset.authPostLogoutRedirectUri,
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let output = "";
  bytes.forEach((byte) => {
    output += String.fromCharCode(byte);
  });
  return btoa(output).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (normalized.length % 4)) % 4;
  return atob(`${normalized}${"=".repeat(padding)}`);
}

function safeJsonParse<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function randomBase64Url(bytesLength: number): string {
  const bytes = new Uint8Array(bytesLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

function readStorageValue(key: string): string {
  try {
    return asNonEmptyString(window.localStorage.getItem(key));
  } catch {
    return "";
  }
}

function writeStorageValue(key: string, value: string): void {
  try {
    if (!value) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors.
  }
}

function clearStorageKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

function readSessionValue(key: string): string {
  try {
    return asNonEmptyString(window.sessionStorage.getItem(key));
  } catch {
    return "";
  }
}

function writeSessionValue(key: string, value: string): void {
  try {
    if (!value) {
      window.sessionStorage.removeItem(key);
      return;
    }
    window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage errors.
  }
}

function clearSessionKeys(): void {
  try {
    window.sessionStorage.removeItem(SESSION_KEY_PKCE_VERIFIER);
    window.sessionStorage.removeItem(SESSION_KEY_OAUTH_STATE);
    window.sessionStorage.removeItem(SESSION_KEY_RETURN_TO);
  } catch {
    // Ignore storage errors.
  }
}

function resolveSharedAuthCookieDomain(hostname: string): string | null {
  const normalizedHost = hostname.trim().toLowerCase();
  if (!normalizedHost) {
    return null;
  }
  if (normalizedHost === "suncoast.systems" || normalizedHost.endsWith(".suncoast.systems")) {
    return SHARED_AUTH_COOKIE_DOMAIN;
  }
  return null;
}

function writeSharedAuthHintCookie(isAuthenticated: boolean): void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return;
  }

  const cookieValue = isAuthenticated ? "1" : "";
  const maxAge = isAuthenticated ? SHARED_AUTH_COOKIE_MAX_AGE_SECONDS : 0;
  const secure = window.location.protocol === "https:";
  const sharedDomain = resolveSharedAuthCookieDomain(window.location.hostname);

  const writeCookie = (domain: string | null) => {
    const segments = [
      `${SHARED_AUTH_COOKIE_NAME}=${cookieValue}`,
      "Path=/",
      "SameSite=Lax",
      `Max-Age=${maxAge}`,
    ];
    if (secure) {
      segments.push("Secure");
    }
    if (domain) {
      segments.push(`Domain=${domain}`);
    }
    document.cookie = segments.join("; ");
  };

  try {
    writeCookie(null);
    if (sharedDomain) {
      writeCookie(sharedDomain);
    }
  } catch {
    // Ignore cookie write issues.
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) {
      return {};
    }
    const payload = parts[1];
    if (!payload) {
      return {};
    }
    const decoded = fromBase64Url(payload);
    const parsed = safeJsonParse<Record<string, unknown>>(decoded);
    return parsed ?? {};
  } catch {
    return {};
  }
}

function parseAccessTokenExpiryMs(token: string): number | null {
  if (!token) {
    return null;
  }
  const payload = decodeJwtPayload(token);
  const expRaw = payload.exp;
  const expSeconds =
    typeof expRaw === "number"
      ? expRaw
      : typeof expRaw === "string"
        ? Number(expRaw)
        : NaN;
  if (!Number.isFinite(expSeconds) || expSeconds <= 0) {
    return null;
  }
  return Math.floor(expSeconds * 1000);
}

function extractClientIdFromToken(token: string): string {
  const payload = decodeJwtPayload(token);

  const azp = asNonEmptyString(typeof payload.azp === "string" ? payload.azp : "");
  if (azp) {
    return azp;
  }

  const audience = payload.aud;
  if (typeof audience === "string") {
    return asNonEmptyString(audience);
  }
  if (Array.isArray(audience)) {
    for (const entry of audience) {
      const value = asNonEmptyString(typeof entry === "string" ? entry : "");
      if (value) {
        return value;
      }
    }
  }

  return "";
}

function pickProfileString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return "";
}

function pickProfileBoolean(record: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") {
      return value;
    }
  }
  return undefined;
}

function normalizeProfile(record: Record<string, unknown>): AuthProfile | null {
  if (!record || Object.keys(record).length === 0) {
    return null;
  }

  const profile: AuthProfile = {
    ...record,
  };

  const sub = pickProfileString(record, ["sub"]);
  const name = pickProfileString(record, ["name"]);
  const givenName = pickProfileString(record, ["given_name", "givenName"]);
  const familyName = pickProfileString(record, ["family_name", "familyName"]);
  const preferredUsername = pickProfileString(record, ["preferred_username", "preferredUsername"]);
  const email = pickProfileString(record, ["email"]);
  const picture = pickProfileString(record, ["picture", "avatar_url", "avatarUrl", "photo"]);
  const emailVerified = pickProfileBoolean(record, ["email_verified", "emailVerified"]);

  if (sub) {
    profile.sub = sub;
  }
  if (name) {
    profile.name = name;
  }
  if (givenName) {
    profile.givenName = givenName;
  }
  if (familyName) {
    profile.familyName = familyName;
  }
  if (preferredUsername) {
    profile.preferredUsername = preferredUsername;
  }
  if (email) {
    profile.email = email;
  }
  if (picture) {
    profile.picture = picture;
  }
  if (typeof emailVerified === "boolean") {
    profile.emailVerified = emailVerified;
  }

  const avatarUrl = resolveAvatarUrl(profile);
  if (avatarUrl) {
    profile.avatarUrl = avatarUrl;
  }

  return profile;
}

function buildProfileFromTokens(idToken: string, accessToken: string): AuthProfile | null {
  const idPayload = idToken ? decodeJwtPayload(idToken) : {};
  const accessPayload = accessToken ? decodeJwtPayload(accessToken) : {};
  return normalizeProfile({
    ...accessPayload,
    ...idPayload,
  });
}

function resolveAvatarUrl(profile: AuthProfile | null): string {
  if (!profile) {
    return "";
  }
  const picture = asNonEmptyString(profile.picture);
  if (picture) {
    return picture;
  }

  const seed =
    asNonEmptyString(profile.email) ||
    asNonEmptyString(profile.preferredUsername) ||
    asNonEmptyString(profile.name) ||
    asNonEmptyString(profile.sub);
  if (!seed) {
    return "";
  }

  return `https://api.dicebear.com/9.x/initials/svg?seed=${encodeURIComponent(seed)}&radius=50&backgroundType=gradientLinear`;
}

function isAccessTokenUsable(accessToken: string, expiresAt: number | null): boolean {
  if (!accessToken) {
    return false;
  }
  if (!expiresAt) {
    return true;
  }
  return Date.now() + EXPIRY_SAFETY_MS < expiresAt;
}

function persistState(state: AuthState): void {
  writeStorageValue(STORAGE_KEY_ACCESS_TOKEN, state.accessToken);
  writeStorageValue(STORAGE_KEY_REFRESH_TOKEN, state.refreshToken);
  writeStorageValue(STORAGE_KEY_ID_TOKEN, state.idToken);
  writeStorageValue(STORAGE_KEY_EXPIRES_AT, state.expiresAt ? String(state.expiresAt) : "");
  writeStorageValue(STORAGE_KEY_PROFILE, state.profile ? JSON.stringify(state.profile) : "");
}

function readStateFromStorage(): AuthState {
  if (typeof window === "undefined") {
    return defaultState;
  }

  const accessToken = readStorageValue(STORAGE_KEY_ACCESS_TOKEN);
  const refreshToken = readStorageValue(STORAGE_KEY_REFRESH_TOKEN);
  const idToken = readStorageValue(STORAGE_KEY_ID_TOKEN);
  const storedExpiresAt = asNumber(readStorageValue(STORAGE_KEY_EXPIRES_AT));
  const tokenExpiresAt = parseAccessTokenExpiryMs(accessToken);
  // Keep UI/session timers tied to the token itself whenever possible.
  const expiresAt = tokenExpiresAt ?? storedExpiresAt;
  if (tokenExpiresAt && tokenExpiresAt !== storedExpiresAt) {
    writeStorageValue(STORAGE_KEY_EXPIRES_AT, String(tokenExpiresAt));
  }
  const profileRaw = readStorageValue(STORAGE_KEY_PROFILE);
  const profileParsed = profileRaw ? safeJsonParse<Record<string, unknown>>(profileRaw) : null;
  const profileFromStorage = normalizeProfile(profileParsed ?? {});
  const profile = profileFromStorage ?? buildProfileFromTokens(idToken, accessToken);
  const isAuthenticated = isAccessTokenUsable(accessToken, expiresAt);

  return {
    status: "ready",
    isAuthenticated,
    accessToken,
    idToken,
    refreshToken,
    expiresAt,
    profile,
    error: null,
  };
}

function toAuthSnapshot(state: AuthState): RuntimeAuthSnapshot {
  return {
    isLoggedIn: state.isAuthenticated,
    status: state.status,
    accessToken: state.accessToken,
    idToken: state.idToken,
    refreshToken: state.refreshToken,
    expiresAt: state.expiresAt,
    profile: state.profile,
    user: state.profile,
  };
}

function updateRuntimeGlobal(state: AuthState): void {
  if (typeof window === "undefined") {
    return;
  }
  const target = window as WindowWithSuncoast;
  if (!target.__SUNCOAST_RUNTIME__ || typeof target.__SUNCOAST_RUNTIME__ !== "object") {
    target.__SUNCOAST_RUNTIME__ = {};
  }
  target.__SUNCOAST_RUNTIME__.auth = toAuthSnapshot(state);
  if (target.__SUNCOAST_AUTH__) {
    target.__SUNCOAST_RUNTIME__.authApi = target.__SUNCOAST_AUTH__;
  }
}

function notifyListeners(state: AuthState): void {
  if (!authStore) {
    return;
  }
  authStore.listeners.forEach((listener) => {
    listener(state);
  });
}

function dispatchAuthEvents(previousAccessToken: string, state: AuthState): void {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(
    new CustomEvent(AUTH_STATE_EVENT, {
      detail: {
        isLoggedIn: state.isAuthenticated,
        status: state.status,
        accessToken: state.accessToken,
        idToken: state.idToken,
        refreshToken: state.refreshToken,
        expiresAt: state.expiresAt,
        profile: state.profile,
      },
    }),
  );

  if (state.accessToken !== previousAccessToken) {
    window.dispatchEvent(
      new CustomEvent(AUTH_TOKEN_EVENT, {
        detail: {
          token: state.accessToken,
        },
      }),
    );
  }
}

function dispatchLogoutEvent(localOnly: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  const detail = {
    localOnly,
    at: Date.now(),
  };
  window.dispatchEvent(new CustomEvent(AUTH_LOGOUT_EVENT, { detail }));
  // Backward compatibility for already-deployed listeners.
  window.dispatchEvent(new CustomEvent(AUTH_LOGOUT_EVENT_LEGACY, { detail }));
}

function applyState(partial: Partial<AuthState>, shouldPersist = true): AuthState {
  if (!authStore) {
    return defaultState;
  }
  const previous = authStore.state;
  const next: AuthState = {
    ...previous,
    ...partial,
  };
  next.isAuthenticated = isAccessTokenUsable(next.accessToken, next.expiresAt);
  authStore.state = next;

  if (typeof window !== "undefined") {
    const globalAuth = (window as WindowWithSuncoast).__SUNCOAST_AUTH__;
    if (globalAuth) {
      globalAuth.accessToken = next.accessToken;
    }
  }

  if (shouldPersist && typeof window !== "undefined") {
    persistState(next);
  }

  writeSharedAuthHintCookie(next.isAuthenticated);
  updateRuntimeGlobal(next);
  notifyListeners(next);
  dispatchAuthEvents(previous.accessToken, next);
  log.debug("state_applied", {
    shouldPersist,
    previous: summarizeAuthStateForLog(previous as unknown as Record<string, unknown>),
    next: summarizeAuthStateForLog(next as unknown as Record<string, unknown>),
    partialKeys: Object.keys(partial),
  });
  return next;
}

function clearPersistedAuthState(): void {
  clearStorageKey(STORAGE_KEY_ACCESS_TOKEN);
  clearStorageKey(STORAGE_KEY_REFRESH_TOKEN);
  clearStorageKey(STORAGE_KEY_ID_TOKEN);
  clearStorageKey(STORAGE_KEY_EXPIRES_AT);
  clearStorageKey(STORAGE_KEY_PROFILE);
}

function getRedirectUri(config: AuthRuntimeConfig): string {
  const explicit = asNonEmptyString(config.redirectUri);
  if (explicit) {
    return explicit;
  }
  const url = new URL(DEFAULT_CALLBACK_PATH, window.location.origin);
  return url.toString();
}

function getPostLogoutRedirectUri(config: AuthRuntimeConfig, overrideValue?: string): string {
  const normalizePostLogoutRedirectUri = (value: string): string => {
    const source = asNonEmptyString(value);
    if (!source) {
      return "";
    }
    try {
      const parsed = new URL(source, window.location.origin);
      if (!parsed.pathname) {
        parsed.pathname = "/";
      }
      return parsed.toString();
    } catch {
      return source;
    }
  };

  const explicitOverride = asNonEmptyString(overrideValue);
  if (explicitOverride) {
    return normalizePostLogoutRedirectUri(explicitOverride);
  }
  const configured = asNonEmptyString(config.postLogoutRedirectUri);
  if (configured) {
    return normalizePostLogoutRedirectUri(configured);
  }
  return new URL("/", window.location.origin).toString();
}

function normalizePath(value: string | undefined, fallback: string): string {
  const source = asNonEmptyString(value);
  if (!source) {
    return fallback;
  }
  return source.startsWith("/") ? source : `/${source}`;
}

function getGatewayCodeParam(config: AuthRuntimeConfig): string {
  const candidate = asNonEmptyString(config.gatewayCodeParam) || DEFAULT_GATEWAY_CODE_PARAM;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(candidate)) {
    return DEFAULT_GATEWAY_CODE_PARAM;
  }
  return candidate;
}

function isGatewayAuthEnabled(config: AuthRuntimeConfig): boolean {
  return Boolean(asNonEmptyString(config.gatewayUrl) && asNonEmptyString(config.gatewayAppSlug));
}

function resolveGatewayAppSlug(config: AuthRuntimeConfig): string | undefined {
  const configured = asNonEmptyString(config.gatewayAppSlug);
  if (!configured) {
    return undefined;
  }
  if (configured !== "shell") {
    return configured;
  }
  if (typeof window === "undefined") {
    return configured;
  }

  const host = window.location.hostname.toLowerCase();
  if (host === "cloudflare-shell-template-app.suncoast.systems") {
    return "shell-prod";
  }

  return configured;
}

function getGatewayStartUrl(config: AuthRuntimeConfig, returnTo: string): string {
  const baseUrl = asNonEmptyString(config.gatewayUrl);
  const appSlug = resolveGatewayAppSlug(config);
  if (!baseUrl || !appSlug) {
    throw new Error("Auth gateway login is not configured.");
  }
  const startPath = normalizePath(config.gatewayStartPath, DEFAULT_GATEWAY_START_PATH);
  const url = new URL(startPath, baseUrl);
  url.searchParams.set("app", appSlug);
  url.searchParams.set("return_to", returnTo);
  return url.toString();
}

function getGatewayExchangeUrl(config: AuthRuntimeConfig): string {
  const baseUrl = asNonEmptyString(config.gatewayUrl);
  if (!baseUrl) {
    throw new Error("Auth gateway exchange is not configured.");
  }
  const exchangePath = normalizePath(config.gatewayExchangePath, DEFAULT_GATEWAY_EXCHANGE_PATH);
  return new URL(exchangePath, baseUrl).toString();
}

async function createCodeChallenge(verifier: string): Promise<string> {
  const input = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", input);
  return toBase64Url(new Uint8Array(digest));
}

function getStore(): AuthStore {
  if (authStore) {
    return authStore;
  }

  const domConfig = readConfigFromDom();
  const config = normalizeConfig(domConfig);
  authStore = {
    config,
    state: readStateFromStorage(),
    listeners: new Set<AuthStateListener>(),
    refreshPromise: null,
  };
  log.info("store_initialized", {
    config: summarizeAuthConfigForLog(config as unknown as Record<string, unknown>),
    state: summarizeAuthStateForLog(authStore.state as unknown as Record<string, unknown>),
  });
  return authStore;
}

function configureStore(config: Partial<AuthRuntimeConfig>): AuthRuntimeConfig {
  const store = getStore();
  const merged = normalizeConfig({
    ...store.config,
    ...config,
  });
  store.config = merged;
  if (typeof window !== "undefined" && (window as WindowWithSuncoast).__SUNCOAST_AUTH__) {
    (window as WindowWithSuncoast).__SUNCOAST_AUTH__!.config = merged;
  }
  log.info("config_updated", {
    config: summarizeAuthConfigForLog(merged as unknown as Record<string, unknown>),
  });
  return merged;
}

function syncStateFromStorage(): AuthState {
  const store = getStore();
  const nextState = readStateFromStorage();
  store.state = nextState;
  updateRuntimeGlobal(nextState);
  log.debug("state_synced_from_storage", {
    state: summarizeAuthStateForLog(nextState as unknown as Record<string, unknown>),
  });
  return nextState;
}

async function fetchUserInfo(accessToken: string): Promise<AuthProfile | null> {
  const { config } = getStore();
  if (!accessToken || !config.userInfoUrl) {
    return null;
  }
  log.debug("userinfo_fetch_start", {
    userInfoUrl: summarizeUrlForLog(config.userInfoUrl),
    accessToken: summarizeTokenForLog(accessToken),
  });
  try {
    const response = await fetch(config.userInfoUrl, {
      method: "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      cache: "no-store",
    });
    if (!response.ok) {
      log.warn("userinfo_fetch_failed_status", {
        status: response.status,
        userInfoUrl: summarizeUrlForLog(config.userInfoUrl),
      });
      return null;
    }
    const payload = (await response.json()) as Record<string, unknown>;
    log.debug("userinfo_fetch_success", {
      profileKeyCount: Object.keys(payload).length,
    });
    return normalizeProfile(payload);
  } catch {
    log.warn("userinfo_fetch_failed_exception");
    return null;
  }
}

function mapTokenResponseToStateUpdate(response: Partial<AuthTokenResponse>): Partial<AuthState> {
  const current = getStore().state;
  const hasAccessTokenInResponse = typeof response.access_token === "string";
  const hasIdTokenInResponse = typeof response.id_token === "string";
  const accessToken = asNonEmptyString(response.access_token ?? current.accessToken);
  const refreshToken = asNonEmptyString(response.refresh_token ?? current.refreshToken);
  let idToken = hasIdTokenInResponse
    ? asNonEmptyString(response.id_token)
    : asNonEmptyString(current.idToken);
  // Token-exchange/refresh responses may omit id_token. When access token changes, keep
  // authorization tied to the active access token instead of a potentially stale id token.
  if (hasAccessTokenInResponse && !hasIdTokenInResponse) {
    idToken = "";
  }
  const tokenExpiresAt = parseAccessTokenExpiryMs(accessToken);

  const expiresInRaw = response.expires_in;
  let expiresAt: number | null = tokenExpiresAt ?? current.expiresAt;
  if (typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw) && expiresInRaw > 0) {
    expiresAt = Date.now() + Math.floor(expiresInRaw * 1000);
  }
  if (tokenExpiresAt) {
    expiresAt = tokenExpiresAt;
  }

  const profile = buildProfileFromTokens(idToken, accessToken);
  return {
    accessToken,
    refreshToken,
    idToken,
    expiresAt,
    profile: profile ?? current.profile,
    error: null,
    status: "ready",
  };
}

async function exchangeGatewayCodeForToken(code: string): Promise<AuthTokenResponse> {
  const { config } = getStore();
  const appSlug = asNonEmptyString(config.gatewayAppSlug);
  if (!appSlug) {
    throw new Error("Auth gateway app slug is not configured.");
  }
  const exchangeUrl = getGatewayExchangeUrl(config);
  const response = await fetch(exchangeUrl, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      code,
      app_slug: appSlug,
    }),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Gateway code exchange failed (${response.status}).`);
  }

  return (await response.json()) as AuthTokenResponse;
}

async function exchangeAuthorizationCodeForToken(
  code: string,
  codeVerifier: string,
  redirectUri: string,
): Promise<AuthTokenResponse> {
  const { config } = getStore();
  if (!config.tokenUrl || !config.clientId) {
    throw new Error("Auth token exchange is not configured.");
  }

  const body = new URLSearchParams();
  body.set("grant_type", "authorization_code");
  body.set("code", code);
  body.set("client_id", config.clientId);
  body.set("redirect_uri", redirectUri);
  body.set("code_verifier", codeVerifier);
  if (config.audience) {
    body.set("audience", config.audience);
  }

  const response = await fetch(config.tokenUrl, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Token exchange failed (${response.status}).`);
  }

  return (await response.json()) as AuthTokenResponse;
}

async function requestRefreshToken(refreshToken: string): Promise<AuthTokenResponse> {
  const { config } = getStore();
  if (!config.tokenUrl || !config.clientId) {
    throw new Error("Auth token refresh is not configured.");
  }

  const body = new URLSearchParams();
  body.set("grant_type", "refresh_token");
  body.set("refresh_token", refreshToken);
  body.set("client_id", config.clientId);
  if (config.audience) {
    body.set("audience", config.audience);
  }

  const response = await fetch(config.tokenUrl, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Token refresh failed (${response.status}).`);
  }

  return (await response.json()) as AuthTokenResponse;
}

async function beginLogin(options?: AuthLoginOptions): Promise<void> {
  const store = getStore();
  const { config } = store;
  if (!config.enabled) {
    throw new Error("Auth is disabled for this shell.");
  }

  const returnTo = asNonEmptyString(options?.returnTo) || window.location.href;
  const redirectUri = getRedirectUri(config);
  log.info("login_start", {
    enabled: config.enabled,
    gatewayEnabled: isGatewayAuthEnabled(config),
    returnTo: summarizeUrlForLog(returnTo),
    redirectUri: summarizeUrlForLog(redirectUri),
  });

  if (isGatewayAuthEnabled(config)) {
    const startUrl = getGatewayStartUrl(config, redirectUri);
    writeSessionValue(SESSION_KEY_PKCE_VERIFIER, "");
    writeSessionValue(SESSION_KEY_OAUTH_STATE, "");
    writeSessionValue(SESSION_KEY_RETURN_TO, returnTo);

    applyState({
      status: "authenticating",
      error: null,
    });

    log.info("login_redirect_gateway", {
      startUrl: summarizeUrlForLog(startUrl),
      appSlug: config.gatewayAppSlug,
    });
    window.location.assign(startUrl);
    return;
  }

  if (!config.authorizationUrl || !config.clientId) {
    throw new Error("Authorization URL or client ID is not configured.");
  }

  const verifier = randomBase64Url(64);
  const challenge = await createCodeChallenge(verifier);
  const state = randomBase64Url(24);
  const authorizationUrl = new URL(config.authorizationUrl);

  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set("redirect_uri", redirectUri);
  authorizationUrl.searchParams.set("scope", config.scope || DEFAULT_SCOPE);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("code_challenge", challenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");
  if (config.audience) {
    authorizationUrl.searchParams.set("audience", config.audience);
  }

  writeSessionValue(SESSION_KEY_PKCE_VERIFIER, verifier);
  writeSessionValue(SESSION_KEY_OAUTH_STATE, state);
  writeSessionValue(SESSION_KEY_RETURN_TO, returnTo);

  applyState({
    status: "authenticating",
    error: null,
  });

  log.info("login_redirect_oauth", {
    authorizationUrl: summarizeUrlForLog(authorizationUrl.toString()),
    audienceConfigured: Boolean(config.audience),
  });
  window.location.assign(authorizationUrl.toString());
}

async function completeLoginFromCallback(callbackUrl?: string): Promise<AuthCallbackResult> {
  const store = getStore();
  const { config } = store;
  const activeUrl = callbackUrl ? new URL(callbackUrl, window.location.origin) : new URL(window.location.href);
  const gatewayCodeParam = getGatewayCodeParam(config);
  const gatewayCode = asNonEmptyString(activeUrl.searchParams.get(gatewayCodeParam));
  const code = asNonEmptyString(activeUrl.searchParams.get("code"));
  const error = asNonEmptyString(activeUrl.searchParams.get("error"));
  const incomingState = asNonEmptyString(activeUrl.searchParams.get("state"));
  const returnTo = readSessionValue(SESSION_KEY_RETURN_TO) || window.location.origin;
  log.info("callback_received", {
    callbackUrl: summarizeUrlForLog(activeUrl.toString()),
    hasGatewayCode: Boolean(gatewayCode),
    hasCode: Boolean(code),
    hasError: Boolean(error),
    returnTo: summarizeUrlForLog(returnTo),
  });

  if (!gatewayCode && !code && !error) {
    log.warn("callback_missing_params");
    return {
      ok: false,
      state: store.state,
      returnTo,
      error: "Missing auth callback parameters.",
    };
  }

  if (error) {
    const reason = asNonEmptyString(activeUrl.searchParams.get("error_description")) || error;
    const nextState = applyState({
      status: "error",
      error: reason,
      isAuthenticated: false,
      accessToken: "",
      refreshToken: "",
      idToken: "",
      expiresAt: null,
      profile: null,
    });
    clearSessionKeys();
    log.warn("callback_error_param", { error: reason });
    return {
      ok: false,
      state: nextState,
      returnTo,
      error: reason,
    };
  }

  if (!config.enabled) {
    const nextState = applyState({
      status: "error",
      error: "Auth is not enabled in this environment.",
    });
    clearSessionKeys();
    log.warn("callback_auth_disabled");
    return {
      ok: false,
      state: nextState,
      returnTo,
      error: nextState.error ?? undefined,
    };
  }

  if (isGatewayAuthEnabled(config)) {
    if (!gatewayCode) {
      const nextState = applyState({
        status: "error",
        error: "Auth gateway callback code was not provided.",
      });
      clearSessionKeys();
      log.warn("callback_gateway_missing_code");
      return {
        ok: false,
        state: nextState,
        returnTo,
        error: nextState.error ?? undefined,
      };
    }

    try {
      applyState({
        status: "authenticating",
        error: null,
      });

      const tokenResponse = await exchangeGatewayCodeForToken(gatewayCode);
      log.info("callback_gateway_exchange_success", {
        accessToken: summarizeTokenForLog(tokenResponse.access_token),
        hasRefreshToken: Boolean(asNonEmptyString(tokenResponse.refresh_token)),
      });
      const nextState = applyState(mapTokenResponseToStateUpdate(tokenResponse));
      const fetchedProfile = await fetchUserInfo(nextState.accessToken);
      if (fetchedProfile) {
        applyState({
          profile: fetchedProfile,
          status: "ready",
          error: null,
        });
      }

      clearSessionKeys();
      log.info("callback_complete_success", {
        mode: "gateway",
        state: summarizeAuthStateForLog(getStore().state as unknown as Record<string, unknown>),
      });
      return {
        ok: true,
        state: getStore().state,
        returnTo,
      };
    } catch (exchangeError) {
      const message =
        exchangeError instanceof Error
          ? exchangeError.message
          : "Failed to complete sign-in callback.";
      const nextState = applyState({
        status: "error",
        error: message,
        isAuthenticated: false,
        accessToken: "",
        refreshToken: "",
        idToken: "",
        expiresAt: null,
        profile: null,
      });
      clearSessionKeys();
      log.error("callback_gateway_exchange_failed", { error: message });
      return {
        ok: false,
        state: nextState,
        returnTo,
        error: message,
      };
    }
  }

  const expectedState = readSessionValue(SESSION_KEY_OAUTH_STATE);
  if (!incomingState || !expectedState || incomingState !== expectedState) {
    const nextState = applyState({
      status: "error",
      error: "Auth callback state validation failed.",
    });
    clearSessionKeys();
    log.warn("callback_state_validation_failed");
    return {
      ok: false,
      state: nextState,
      returnTo,
      error: nextState.error ?? undefined,
    };
  }

  const verifier = readSessionValue(SESSION_KEY_PKCE_VERIFIER);
  if (!verifier) {
    const nextState = applyState({
      status: "error",
      error: "Missing PKCE verifier for auth callback.",
    });
    clearSessionKeys();
    log.warn("callback_missing_pkce_verifier");
    return {
      ok: false,
      state: nextState,
      returnTo,
      error: nextState.error ?? undefined,
    };
  }

  if (!code) {
    const nextState = applyState({
      status: "error",
      error: "Auth callback code was not provided.",
    });
    clearSessionKeys();
    log.warn("callback_missing_code");
    return {
      ok: false,
      state: nextState,
      returnTo,
      error: nextState.error ?? undefined,
    };
  }

  try {
    applyState({
      status: "authenticating",
      error: null,
    });

    const tokenResponse = await exchangeAuthorizationCodeForToken(code, verifier, getRedirectUri(config));
    log.info("callback_oauth_exchange_success", {
      accessToken: summarizeTokenForLog(tokenResponse.access_token),
      hasRefreshToken: Boolean(asNonEmptyString(tokenResponse.refresh_token)),
    });
    const nextState = applyState(mapTokenResponseToStateUpdate(tokenResponse));
    const fetchedProfile = await fetchUserInfo(nextState.accessToken);
    if (fetchedProfile) {
      applyState({
        profile: fetchedProfile,
        status: "ready",
        error: null,
      });
    }

    clearSessionKeys();
    log.info("callback_complete_success", {
      mode: "oauth",
      state: summarizeAuthStateForLog(getStore().state as unknown as Record<string, unknown>),
    });
    return {
      ok: true,
      state: getStore().state,
      returnTo,
    };
  } catch (exchangeError) {
    const message =
      exchangeError instanceof Error
        ? exchangeError.message
        : "Failed to complete sign-in callback.";
    const nextState = applyState({
      status: "error",
      error: message,
      isAuthenticated: false,
      accessToken: "",
      refreshToken: "",
      idToken: "",
      expiresAt: null,
      profile: null,
    });
    clearSessionKeys();
    log.error("callback_oauth_exchange_failed", { error: message });
    return {
      ok: false,
      state: nextState,
      returnTo,
      error: message,
    };
  }
}

async function refreshSession(force = false): Promise<boolean> {
  const store = getStore();

  if (!force && isAccessTokenUsable(store.state.accessToken, store.state.expiresAt)) {
    log.debug("refresh_skipped_token_still_usable", { force });
    return true;
  }

  const refreshToken = asNonEmptyString(store.state.refreshToken);
  if (!refreshToken) {
    log.warn("refresh_skipped_missing_refresh_token", { force });
    return false;
  }

  if (store.refreshPromise) {
    log.debug("refresh_join_inflight");
    return store.refreshPromise;
  }

  log.info("refresh_start", {
    force,
    state: summarizeAuthStateForLog(store.state as unknown as Record<string, unknown>),
  });
  store.refreshPromise = (async () => {
    try {
      const refreshed = await requestRefreshToken(refreshToken);
      log.info("refresh_exchange_success", {
        accessToken: summarizeTokenForLog(refreshed.access_token),
        hasRefreshToken: Boolean(asNonEmptyString(refreshed.refresh_token)),
      });
      const nextState = applyState(mapTokenResponseToStateUpdate(refreshed));
      const fetchedProfile = await fetchUserInfo(nextState.accessToken);
      if (fetchedProfile) {
        applyState({
          profile: fetchedProfile,
          status: "ready",
          error: null,
        });
      }
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to refresh auth session.";
      applyState({
        status: "error",
        error: message,
        isAuthenticated: false,
        accessToken: "",
        idToken: "",
        refreshToken: "",
        expiresAt: null,
        profile: null,
      });
      clearPersistedAuthState();
      log.error("refresh_failed", { error: message });
      return false;
    } finally {
      if (authStore) {
        authStore.refreshPromise = null;
      }
      log.debug("refresh_finished");
    }
  })();

  return store.refreshPromise;
}

async function ensureFreshToken(minValiditySeconds = 0): Promise<boolean> {
  const store = getStore();
  const accessToken = asNonEmptyString(store.state.accessToken);
  if (!accessToken) {
    return false;
  }

  const minValidityMs = Math.max(0, Math.floor(minValiditySeconds * 1000));
  const expiresAt = store.state.expiresAt;
  const shouldForceRefresh =
    typeof expiresAt === "number" && Number.isFinite(expiresAt)
      ? Date.now() + EXPIRY_SAFETY_MS + minValidityMs >= expiresAt
      : false;

  if (!shouldForceRefresh && isAccessTokenUsable(store.state.accessToken, store.state.expiresAt)) {
    return true;
  }

  return refreshSession(true);
}

async function refreshProfile(): Promise<AuthProfile | null> {
  const store = getStore();
  const token = store.state.accessToken;
  if (!token) {
    return store.state.profile;
  }

  const fromUserInfo = await fetchUserInfo(token);
  if (fromUserInfo) {
    applyState({
      profile: fromUserInfo,
      status: "ready",
      error: null,
    });
    return fromUserInfo;
  }

  const fromTokens = buildProfileFromTokens(store.state.idToken, token);
  if (fromTokens) {
    applyState({
      profile: fromTokens,
      status: "ready",
      error: null,
    });
    return fromTokens;
  }

  return store.state.profile;
}

async function logout(options?: AuthLogoutOptions): Promise<void> {
  const store = getStore();
  const { config } = store;
  const configuredClientId = asNonEmptyString(config.clientId);
  const currentIdToken = asNonEmptyString(store.state.idToken);
  const idTokenClientId = extractClientIdFromToken(currentIdToken);
  const accessTokenClientId = extractClientIdFromToken(asNonEmptyString(store.state.accessToken));
  const returnTo = getPostLogoutRedirectUri(config, options?.returnTo);
  const localOnly = options?.localOnly === true;
  const logoutUrl = asNonEmptyString(config.logoutUrl);
  log.info("logout_start", {
    localOnly,
    configuredLogoutUrl: summarizeUrlForLog(logoutUrl),
    returnTo: summarizeUrlForLog(returnTo),
    hasIdToken: Boolean(currentIdToken),
    configuredClientId,
    idTokenClientId,
    accessTokenClientId,
  });

  applyState({
    status: "ready",
    isAuthenticated: false,
    accessToken: "",
    idToken: "",
    refreshToken: "",
    expiresAt: null,
    profile: null,
    error: null,
  });
  clearPersistedAuthState();
  clearSessionKeys();
  dispatchLogoutEvent(localOnly);

  if (localOnly) {
    log.info("logout_complete_local_only");
    return;
  }

  if (logoutUrl) {
    const target = new URL(logoutUrl);
    target.searchParams.set("post_logout_redirect_uri", returnTo);

    // Prefer token-derived client IDs so logout parameters stay aligned with
    // the active browser session when static config drifts.
    const logoutClientId =
      idTokenClientId || configuredClientId || accessTokenClientId;
    if (logoutClientId) {
      target.searchParams.set("client_id", logoutClientId);
    }

    // Provide a valid id_token_hint when possible so Keycloak can complete
    // provider logout without stopping on the intermediate confirmation page.
    const canUseIdTokenHint = Boolean(currentIdToken);
    if (canUseIdTokenHint) {
      target.searchParams.set("id_token_hint", currentIdToken);
    } else {
      target.searchParams.delete("id_token_hint");
    }

    window.location.assign(target.toString());
    log.info("logout_redirect_provider", {
      logoutUrl: summarizeUrlForLog(target.toString()),
      usedClientId: logoutClientId,
      hasIdTokenHint: canUseIdTokenHint,
    });
    return;
  }

  log.info("logout_redirect_local_return", {
    returnTo: summarizeUrlForLog(returnTo),
  });
  window.location.assign(returnTo);
}

function setTokens(tokens: Partial<AuthTokenResponse>): AuthState {
  return applyState(mapTokenResponseToStateUpdate(tokens));
}

function subscribe(listener: AuthStateListener): () => void {
  const store = getStore();
  store.listeners.add(listener);
  listener(store.state);
  return () => {
    store.listeners.delete(listener);
  };
}

function createApi(): SuncoastAuthApi {
  return {
    config: getStore().config,
    accessToken: getStore().state.accessToken,
    isLoggedIn: () => getStore().state.isAuthenticated,
    getState: () => getStore().state,
    getAccessToken: () => getStore().state.accessToken,
    getIdToken: () => getStore().state.idToken,
    getRefreshToken: () => getStore().state.refreshToken,
    getProfile: () => getStore().state.profile,
    getAvatarUrl: () => resolveAvatarUrl(getStore().state.profile),
    configure: (config) => configureStore(config),
    subscribe: (listener) => subscribe(listener),
    login: (options) => beginLogin(options),
    logout: (options) => logout(options),
    refreshSession: (force = false) => refreshSession(force),
    ensureFreshToken: (minValiditySeconds = 0) => ensureFreshToken(minValiditySeconds),
    updateToken: (minValiditySeconds = 0) => ensureFreshToken(minValiditySeconds),
    refreshAccessToken: (minValiditySeconds = 0) => ensureFreshToken(minValiditySeconds),
    refreshToken: (minValiditySeconds = 0) => ensureFreshToken(minValiditySeconds),
    refreshProfile: () => refreshProfile(),
    handleRedirectCallback: (callbackUrl) => completeLoginFromCallback(callbackUrl),
    setTokens: (tokens) => setTokens(tokens),
    clear: () => {
      applyState({
        status: "ready",
        isAuthenticated: false,
        accessToken: "",
        idToken: "",
        refreshToken: "",
        expiresAt: null,
        profile: null,
        error: null,
      });
      clearPersistedAuthState();
      clearSessionKeys();
      dispatchLogoutEvent(true);
    },
  };
}

export function ensureSuncoastAuth(config?: Partial<AuthRuntimeConfig>): SuncoastAuthApi {
  if (typeof window === "undefined") {
    return createApi();
  }

  const store = getStore();
  if (config && Object.keys(config).length > 0) {
    configureStore(config);
  } else {
    configureStore(readConfigFromDom());
  }

  syncStateFromStorage();
  writeSharedAuthHintCookie(store.state.isAuthenticated);
  const currentWindow = window as WindowWithSuncoast;
  if (!currentWindow.__SUNCOAST_AUTH__) {
    currentWindow.__SUNCOAST_AUTH__ = createApi();
  } else {
    currentWindow.__SUNCOAST_AUTH__.config = store.config;
    currentWindow.__SUNCOAST_AUTH__.accessToken = store.state.accessToken;
  }

  updateRuntimeGlobal(store.state);
  dispatchAuthEvents(store.state.accessToken, store.state);
  log.debug("ensure_auth_ready", {
    config: summarizeAuthConfigForLog(store.config as unknown as Record<string, unknown>),
    state: summarizeAuthStateForLog(store.state as unknown as Record<string, unknown>),
  });
  return currentWindow.__SUNCOAST_AUTH__;
}

export function getSuncoastAuth(): SuncoastAuthApi {
  return ensureSuncoastAuth();
}

export function getAuthState(): AuthState {
  return getStore().state;
}

export function isLoggedIn(): boolean {
  return getStore().state.isAuthenticated;
}

export function subscribeToAuthState(listener: AuthStateListener): () => void {
  return subscribe(listener);
}

export function configureSuncoastAuth(config: Partial<AuthRuntimeConfig>): AuthRuntimeConfig {
  ensureSuncoastAuth();
  return configureStore(config);
}
