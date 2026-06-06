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
const RUNTIME_DEVICE_PROFILE_EVENT = "suncoast-runtime-device-profile";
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

type RuntimeDeviceOrientation = "portrait" | "landscape" | "unknown";
type RuntimePointerMode = "fine" | "coarse" | "none" | "mixed" | "unknown";
type RuntimeBrowserFamily = "chrome" | "safari" | "firefox" | "edge" | "unknown";
type RuntimeClientHint = {
  mobile?: boolean;
  platform?: string;
  platformVersion?: string;
  architecture?: string;
  bitness?: string;
  model?: string;
  formFactor?: string;
  wow64?: boolean;
  uaFullVersion?: string;
  brands?: Array<{ brand: string; version: string }>;
  fullVersionList?: Array<{ brand: string; version: string }>;
};
type RuntimeColorProfile = {
  preferDarkMode?: boolean;
  prefersForcedColors?: boolean;
  prefersReducedMotion?: boolean;
  prefersHighContrast?: "more" | "less" | "no-preference" | "custom" | "unknown";
  invertColors?: boolean;
};
type RuntimeCapabilityProfile = {
  webSocketSupported?: boolean;
  serviceWorkerSupported?: boolean;
  indexedDbSupported?: boolean;
  localStorageSupported?: boolean;
  sessionStorageSupported?: boolean;
  geolocationSupported?: boolean;
  mediaDevicesSupported?: boolean;
  pushManagerSupported?: boolean;
  webTransportSupported?: boolean;
  wakeLockSupported?: boolean;
  webglSupported?: boolean;
  hasSecureContext?: boolean;
  crossOriginIsolated?: boolean;
  fullscreenAvailable?: boolean;
  notificationsSupported?: boolean;
};
type RuntimeWebGLProfile = {
  supported?: boolean;
  version?: string;
  vendor?: string;
  renderer?: string;
  maxTextureSize?: number;
  maxViewportWidth?: number;
  maxViewportHeight?: number;
};
type RuntimePerformanceProfile = {
  cpuCores?: number | null;
  deviceMemoryGB?: number | null;
  estimatedPerformanceClass?: "low" | "mid" | "high" | "unknown";
  platformHardwareConcurrency?: number | null;
  cpuBenchmarkScore?: number;
  runtimeMemory?: {
    jsHeapSizeLimit?: number;
    totalJSHeapSize?: number;
    usedJSHeapSize?: number;
  } | null;
};
type RuntimeLocationProfile = {
  timezone?: string;
  timezoneOffsetMinutes?: number;
  locale?: string;
  resolvedLanguages?: string[];
  pageVisibility?: DocumentVisibilityState;
  online?: boolean;
  protocol?: string;
  hostname?: string;
  pathname?: string;
  referrer?: string;
};
type RuntimeDisplayProfile = {
  orientation?: {
    angle?: number | null;
    type?: string | null;
  };
  colorDepth?: number;
  pixelDepth?: number;
  outerWidth?: number;
  outerHeight?: number;
  innerWidth?: number;
  innerHeight?: number;
};
type RuntimeResourceProfile = {
  storage?: {
    localStorageSupported?: boolean;
    sessionStorageSupported?: boolean;
    storageAvailable?: boolean;
    estimatedQuotaBytes?: number;
    estimatedUsageBytes?: number;
  };
  clipboard?: {
    readTextSupported?: boolean;
    writeTextSupported?: boolean;
  };
  media?: {
    codecs?: string[];
    hasAudioContext?: boolean;
    audioContextSampleRate?: number;
    audioContextState?: string;
    hasMediaDevices?: boolean;
  };
  documentMeta?: {
    referrer?: string;
    title?: string;
    doctype?: string;
    visibility?: DocumentVisibilityState;
    readyState?: DocumentReadyState;
    languageList?: string[];
  };
};
type RuntimeBatteryProfile = {
  supported?: boolean;
  charging?: boolean;
  level?: number;
  chargingTime?: number;
  dischargingTime?: number;
};

type RuntimeDeviceProfile = {
  asOf: number;
  viewport: {
    width: number;
    height: number;
    orientation: RuntimeDeviceOrientation;
  };
  screen: {
    width: number;
    height: number;
    availWidth: number;
    availHeight: number;
    colorDepth: number;
    pixelDepth: number;
  };
  device: {
    isTouchDevice: boolean;
    hasFinePointer: boolean;
    hasCoarsePointer: boolean;
    hasHover: boolean;
    hasPointer: boolean;
    hasAnyPointerFine: boolean;
    hasAnyPointerCoarse: boolean;
    anyHover: boolean;
    anyNoHover: boolean;
    pointerMode: RuntimePointerMode;
    maxTouchPoints: number;
    supportsTouchEvents: boolean;
    prefersReducedMotion: boolean;
    prefersContrast: "more" | "less" | "no-preference" | "custom";
    pixelRatio: number;
    dpr: number;
    devicePixelRatio: number;
    isMobileLikely: boolean;
    isDesktopLikely: boolean;
    isMouseLikely: boolean;
    isStandalone: boolean;
  };
  os: {
    userAgent: string;
    platform: string;
    vendor: string;
    language: string;
    languages: string[];
    timezoneOffsetMinutes: number;
    isWindows: boolean;
    isMac: boolean;
    isIos: boolean;
    isAndroid: boolean;
    browser: RuntimeBrowserFamily;
    online: boolean;
    cookieEnabled: boolean;
    hardwareConcurrency: number | null;
    deviceMemory: number | null;
  };
  network: {
    type: string;
    effectiveType: string;
    downlink: number;
    rtt: number;
    saveData: boolean;
  };
  clientHints?: RuntimeClientHint;
  colorProfile?: RuntimeColorProfile;
  capabilities?: RuntimeCapabilityProfile;
  webgl?: RuntimeWebGLProfile;
  battery?: RuntimeBatteryProfile;
  performanceProfile?: RuntimePerformanceProfile;
  location?: RuntimeLocationProfile;
  display?: RuntimeDisplayProfile;
  resourceProfile?: RuntimeResourceProfile;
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
    authApi?: SuncoastAuthApi;
    deviceProfile?: RuntimeDeviceProfile;
    displayProfile?: RuntimeDeviceProfile;
    getDeviceProfile?: () => RuntimeDeviceProfile;
    getDisplayProfile?: () => RuntimeDeviceProfile;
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
const RUNTIME_DEVICE_PROFILE_ASYNC_TTL_MS = 30_000;

type RuntimeDeviceProfileCache = Partial<
  Pick<RuntimeDeviceProfile, "clientHints" | "colorProfile" | "capabilities" | "webgl" | "battery" | "performanceProfile" | "location" | "display">
  & { resourceProfile: RuntimeResourceProfile }
>;

let runtimeDeviceProfileExtras: RuntimeDeviceProfileCache = {};
let runtimeDeviceProfileAsyncAt = 0;
let runtimeDeviceProfileAsyncRunning = false;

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

let hasRuntimeDeviceListeners = false;
let runtimeDeviceProfileSyncLogged = false;

export function getRuntimeDeviceProfileSnapshot(): RuntimeDeviceProfile {
  return getDeviceProfileSnapshot();
}

export function getRuntimeDisplayProfileSnapshot(): RuntimeDeviceProfile {
  return getDeviceProfileSnapshot();
}

function emitRuntimeDeviceProfileEvent(profile: RuntimeDeviceProfile): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.dispatchEvent(
      new CustomEvent(RUNTIME_DEVICE_PROFILE_EVENT, {
        detail: {
          deviceProfile: profile,
          displayProfile: profile,
        },
      }),
    );
  } catch {
    // Ignore event dispatch failures.
  }
}

function logRuntimeDeviceProfileDetected(profile: RuntimeDeviceProfile, reason: string): void {
  try {
    log.info("runtime_device_profile_detected", {
      reason,
      asOf: profile.asOf,
      pointerMode: profile.device?.pointerMode,
      isTouchDevice: profile.device?.isTouchDevice,
      hasFinePointer: profile.device?.hasFinePointer,
      hasCoarsePointer: profile.device?.hasCoarsePointer,
      hasHover: profile.device?.hasHover,
      isMobileLikely: profile.device?.isMobileLikely,
      isDesktopLikely: profile.device?.isDesktopLikely,
      viewportWidth: profile.viewport?.width,
      viewportHeight: profile.viewport?.height,
      screenWidth: profile.screen?.width,
      screenHeight: profile.screen?.height,
      hasStorage: Boolean(profile.resourceProfile?.storage?.storageAvailable),
      storageQuotaBytes: profile.resourceProfile?.storage?.estimatedQuotaBytes ?? null,
      hasClipboardRead: Boolean(profile.resourceProfile?.clipboard?.readTextSupported),
      hasClipboardWrite: Boolean(profile.resourceProfile?.clipboard?.writeTextSupported),
      mediaCodecCount: Array.isArray(profile.resourceProfile?.media?.codecs)
        ? profile.resourceProfile.media.codecs.length
        : 0,
      hasAudioContext: Boolean(profile.resourceProfile?.media?.hasAudioContext),
      hasBattery: Boolean(profile.battery?.supported),
    });
  } catch {
    // Ignore log formatting issues.
  }
}

function normalizeRuntimeNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function safeMatchMedia(query: string): boolean {
  try {
    if (typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

function safeDocumentMeta(): RuntimeResourceProfile["documentMeta"] {
  const documentReferrer = (() => {
    try {
      return document.referrer;
    } catch {
      return "";
    }
  })();

  const visibility = (() => {
    try {
      return document.visibilityState;
    } catch {
      return "hidden" as DocumentVisibilityState;
    }
  })();

  const readyState = (() => {
    try {
      return document.readyState;
    } catch {
      return "loading" as DocumentReadyState;
    }
  })();

  const doctype = (() => {
    try {
      return document.doctype?.name || "";
    } catch {
      return "";
    }
  })();

  return {
    referrer: documentReferrer || undefined,
    title: document.title || undefined,
    doctype,
    visibility,
    readyState,
    languageList: (() => {
      const values = (() => {
        try {
          const getter = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
          return typeof getter === "function" ? getter("language") : [];
        } catch {
          return [];
        }
      })();
      return safeStringArray(values || []);
    })(),
  };
}

function readClipboardProfile(): RuntimeResourceProfile["clipboard"] {
  const clipboard = (navigator as { clipboard?: { readText?: () => Promise<string>; writeText?: (text: string) => Promise<void> } }).clipboard;
  if (!clipboard) {
    return {
      readTextSupported: false,
      writeTextSupported: false,
    };
  }
  return {
    readTextSupported: typeof clipboard.readText === "function",
    writeTextSupported: typeof clipboard.writeText === "function",
  };
}

function readMediaProfile(): RuntimeResourceProfile["media"] {
  const media = document.createElement("audio");
  const video = document.createElement("video");
  const codecs: string[] = [];

  const audioCodecs = [
    "audio/mp4; codecs=\"mp4a.40.2\"",
    "audio/webm; codecs=\"opus\"",
    "audio/wav",
  ];
  const videoCodecs = [
    "video/mp4; codecs=\"avc1.42E01E, mp4a.40.2\"",
    "video/mp4; codecs=\"hev1.1.6.L93.B0\"",
    "video/webm; codecs=\"vp9\"",
    "video/webm; codecs=\"vp8\"",
    "video/ogg; codecs=\"theora\"",
  ];

  const checkCodec = (mediaElement: HTMLMediaElement, candidate: string): void => {
    try {
      const result = mediaElement.canPlayType(candidate);
      if (result === "probably" || result === "maybe") {
        codecs.push(candidate);
      }
    } catch {
      // Ignore codec probe failures.
    }
  };

  for (const codec of audioCodecs) {
    checkCodec(media, codec);
  }
  for (const codec of videoCodecs) {
    checkCodec(video, codec);
  }

  const AudioContextCtor = (window as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
    || (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  let audioContextSampleRate: number | undefined;
  let audioContextState: string | undefined;
  if (typeof AudioContextCtor === "function") {
    try {
      const context = new AudioContextCtor();
      if (typeof context.sampleRate === "number") {
        audioContextSampleRate = context.sampleRate;
      }
      if (typeof context.state === "string") {
        audioContextState = context.state;
      }
      if (typeof context.close === "function") {
        void context.close();
      }
    } catch {
      // Ignore audio context probe failures.
    }
  }

  return {
    codecs: codecs.slice(0, 20),
    hasAudioContext: typeof AudioContextCtor === "function",
    audioContextSampleRate,
    audioContextState,
    hasMediaDevices: typeof (navigator as { mediaDevices?: { enumerateDevices?: () => Promise<unknown[]> } }).mediaDevices?.enumerateDevices === "function",
  };
}

function readStorageProfile(): Promise<RuntimeResourceProfile["storage"]> {
  const localStorageSupported = (() => {
    try {
      window.localStorage.setItem("__suncoast_runtime_probe__", "1");
      window.localStorage.removeItem("__suncoast_runtime_probe__");
      return true;
    } catch {
      return false;
    }
  })();

  const sessionStorageSupported = (() => {
    try {
      window.sessionStorage.setItem("__suncoast_runtime_probe__", "1");
      window.sessionStorage.removeItem("__suncoast_runtime_probe__");
      return true;
    } catch {
      return false;
    }
  })();

  const storageContainer = (navigator as { storage?: { estimate?: () => Promise<{ quota?: number; usage?: number }> } }).storage;
  if (!storageContainer || typeof storageContainer.estimate !== "function") {
    return Promise.resolve({
      localStorageSupported,
      sessionStorageSupported,
      storageAvailable: Boolean(localStorageSupported || sessionStorageSupported),
      estimatedQuotaBytes: undefined,
      estimatedUsageBytes: undefined,
    });
  }

  return storageContainer
    .estimate()
    .then((estimate) => ({
      localStorageSupported,
      sessionStorageSupported,
      storageAvailable: Boolean(localStorageSupported || sessionStorageSupported),
      estimatedQuotaBytes:
        typeof estimate.quota === "number" && Number.isFinite(estimate.quota) ? Math.max(0, estimate.quota) : undefined,
      estimatedUsageBytes:
        typeof estimate.usage === "number" && Number.isFinite(estimate.usage) ? Math.max(0, estimate.usage) : undefined,
    }))
    .catch(() => ({
      localStorageSupported,
      sessionStorageSupported,
      storageAvailable: Boolean(localStorageSupported || sessionStorageSupported),
      estimatedQuotaBytes: undefined,
      estimatedUsageBytes: undefined,
    }));
}

function normalizeBrowserFamily(userAgent: string): RuntimeBrowserFamily {
  const candidate = userAgent.toLowerCase();
  if (candidate.includes("edg/")) {
    return "edge";
  }
  if (candidate.includes("chrome/")) {
    return "chrome";
  }
  if (candidate.includes("firefox/")) {
    return "firefox";
  }
  if (candidate.includes("safari/")) {
    return "safari";
  }
  return "unknown";
}

function normalizeContrastPreference(prefers: string): "more" | "less" | "no-preference" | "custom" {
  if (prefers === "more") {
    return "more";
  }
  if (prefers === "less") {
    return "less";
  }
  if (prefers === "no-preference") {
    return "no-preference";
  }
  return "custom";
}

function mergeWithDeviceProfileCache(profile: RuntimeDeviceProfile): RuntimeDeviceProfile {
  return {
    ...profile,
    clientHints: {
      ...(profile.clientHints || {}),
      ...(runtimeDeviceProfileExtras.clientHints || {}),
    },
    colorProfile: {
      ...(profile.colorProfile || {}),
      ...(runtimeDeviceProfileExtras.colorProfile || {}),
    },
    capabilities: {
      ...(profile.capabilities || {}),
      ...(runtimeDeviceProfileExtras.capabilities || {}),
    },
    webgl: {
      ...(profile.webgl || {}),
      ...(runtimeDeviceProfileExtras.webgl || {}),
    },
    battery: {
      ...(profile.battery || {}),
      ...(runtimeDeviceProfileExtras.battery || {}),
    },
    performanceProfile: {
      ...(profile.performanceProfile || {}),
      ...(runtimeDeviceProfileExtras.performanceProfile || {}),
    },
    location: {
      ...(profile.location || {}),
      ...(runtimeDeviceProfileExtras.location || {}),
    },
    display: {
      ...(profile.display || {}),
      ...(runtimeDeviceProfileExtras.display || {}),
    },
    resourceProfile: {
      ...(profile.resourceProfile || {}),
      ...(runtimeDeviceProfileExtras.resourceProfile || {}),
    },
  };
}

function readDeviceModelFromUserAgent(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  const matchAndroidModel = /android[^;]*;\s*([^;)]+)$/i.exec(userAgent);
  if (matchAndroidModel?.[1]) {
    return matchAndroidModel[1].trim();
  }

  if (/iphone/.test(ua)) {
    return "iPhone";
  }
  if (/ipad/.test(ua)) {
    return "iPad";
  }
  if (/ipod/.test(ua)) {
    return "iPod";
  }
  if (/macintosh|mac os x/.test(ua)) {
    return "Mac";
  }
  if (/windows/.test(ua)) {
    return "Windows";
  }

  return "";
}

function estimatePerformanceClass(cpuCores: number | null, deviceMemoryGB: number | null): "low" | "mid" | "high" {
  const cores = cpuCores ?? 2;
  const memory = deviceMemoryGB ?? 2;
  if (cores <= 2 && memory <= 3) {
    return "low";
  }
  if (cores >= 6 && memory >= 8) {
    return "high";
  }
  return "mid";
}

function safeStringArray(values: string[] | undefined): string[] {
  if (!Array.isArray(values)) {
    return [];
  }
  return values
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter((value) => value.length > 0);
}

function readClientHintsProfile(): RuntimeClientHint {
  const hintsRaw = (navigator as { userAgentData?: { getHighEntropyValues?: (hints: string[]) => Promise<{ platform?: string; platformVersion?: string; architecture?: string; bitness?: string; model?: string; uaFullVersion?: string; fullVersionList?: Array<{ brand: string; version: string }>; formFactor?: string; wow64?: boolean; brands?: Array<{ brand: string; version: string }> }>; mobile?: boolean; platform?: string; platformVersion?: string; architecture?: string; bitness?: string; model?: string; uaFullVersion?: string; fullVersionList?: Array<{ brand: string; version: string }>; formFactor?: string; wow64?: boolean; brands?: Array<{ brand: string; version: string }> }; })
    .userAgentData;
  if (!hintsRaw) {
    return {};
  }

  const direct: RuntimeClientHint = {
    mobile: typeof hintsRaw.mobile === "boolean" ? hintsRaw.mobile : undefined,
    platform: typeof hintsRaw.platform === "string" ? hintsRaw.platform : undefined,
    platformVersion: typeof hintsRaw.platformVersion === "string" ? hintsRaw.platformVersion : undefined,
    architecture: typeof hintsRaw.architecture === "string" ? hintsRaw.architecture : undefined,
    bitness: typeof hintsRaw.bitness === "string" ? hintsRaw.bitness : undefined,
    model: typeof hintsRaw.model === "string" ? hintsRaw.model : undefined,
    formFactor: typeof hintsRaw.formFactor === "string" ? hintsRaw.formFactor : undefined,
    wow64: typeof hintsRaw.wow64 === "boolean" ? hintsRaw.wow64 : undefined,
    uaFullVersion: typeof hintsRaw.uaFullVersion === "string" ? hintsRaw.uaFullVersion : undefined,
    brands: Array.isArray((hintsRaw as { brands?: unknown }).brands)
      ? (hintsRaw as { brands?: Array<{ brand: string; version: string }> }).brands
      : [],
    fullVersionList: Array.isArray((hintsRaw as { fullVersionList?: unknown }).fullVersionList)
      ? (hintsRaw as { fullVersionList?: Array<{ brand: string; version: string }> }).fullVersionList
      : [],
  };

  const modelFromUa = readDeviceModelFromUserAgent(navigator.userAgent || "");
  if (!direct.model && modelFromUa) {
    direct.model = modelFromUa;
  }

  if (typeof hintsRaw.getHighEntropyValues !== "function") {
    return direct;
  }

  void hintsRaw
    .getHighEntropyValues([
      "platform",
      "platformVersion",
      "architecture",
      "bitness",
      "model",
      "mobile",
      "formFactor",
      "uaFullVersion",
      "fullVersionList",
      "brands",
      "wow64",
    ])
    .then((details) => {
      const detailHints = details as Record<string, unknown>;
      const next: RuntimeClientHint = {
        ...direct,
        mobile: typeof detailHints.mobile === "boolean" ? detailHints.mobile : direct.mobile,
        platform: typeof detailHints.platform === "string" ? detailHints.platform : direct.platform,
        platformVersion:
          typeof detailHints.platformVersion === "string" ? detailHints.platformVersion : direct.platformVersion,
        architecture: typeof detailHints.architecture === "string" ? detailHints.architecture : direct.architecture,
        bitness: typeof detailHints.bitness === "string" ? detailHints.bitness : direct.bitness,
        model: typeof detailHints.model === "string" ? detailHints.model : direct.model,
        formFactor: typeof detailHints.formFactor === "string" ? detailHints.formFactor : direct.formFactor,
        wow64: typeof detailHints.wow64 === "boolean" ? detailHints.wow64 : direct.wow64,
        uaFullVersion: typeof detailHints.uaFullVersion === "string" ? detailHints.uaFullVersion : direct.uaFullVersion,
        brands: Array.isArray(detailHints.brands) ? detailHints.brands : direct.brands,
        fullVersionList: Array.isArray(detailHints.fullVersionList)
          ? detailHints.fullVersionList
          : direct.fullVersionList,
      };

      runtimeDeviceProfileExtras = {
        ...runtimeDeviceProfileExtras,
        clientHints: next,
      };
      runtimeDeviceProfileAsyncAt = Date.now();
      if (typeof window !== "undefined") {
        emitRuntimeDeviceProfileEvent(mergeWithDeviceProfileCache(computeRuntimeDeviceProfile()));
      }
    })
    .catch(() => {
      // High-entropy hints are optional.
    });

  return direct;
}

function readColorProfile(): RuntimeColorProfile {
  return {
    preferDarkMode: safeMatchMedia("(prefers-color-scheme: dark)"),
    prefersForcedColors: safeMatchMedia("(forced-colors: active)"),
    prefersReducedMotion: safeMatchMedia("(prefers-reduced-motion: reduce)"),
    prefersHighContrast: normalizeContrastPreference(
      safeMatchMedia("(prefers-contrast: more)")
        ? "more"
        : safeMatchMedia("(prefers-contrast: less)")
          ? "less"
          : safeMatchMedia("(prefers-contrast: no-preference)")
            ? "no-preference"
            : "custom",
    ),
    invertColors: safeMatchMedia("(inverted-colors: inverted)"),
  };
}

function readCapabilitiesProfile(): RuntimeCapabilityProfile {
  const hasStorage = (storeLike: Storage | undefined): boolean => {
    try {
      if (!storeLike) {
        return false;
      }
      const token = "__suncoast_runtime_probe__";
      storeLike.setItem(token, token);
      storeLike.removeItem(token);
      return true;
    } catch {
      return false;
    }
  };

  const has = <T extends unknown>(value: T): boolean => value !== undefined && value !== null;

  const nav = navigator;
  const serviceWorker = (nav as { serviceWorker?: unknown }).serviceWorker as Record<string, unknown> | undefined;

  return {
    webSocketSupported: has(window.WebSocket),
    serviceWorkerSupported: has((nav as { serviceWorker?: unknown }).serviceWorker),
    indexedDbSupported: has(window.indexedDB),
    localStorageSupported: hasStorage(window.localStorage),
    sessionStorageSupported: hasStorage(window.sessionStorage),
    geolocationSupported: has((nav as { geolocation?: unknown }).geolocation),
    mediaDevicesSupported: has((nav as { mediaDevices?: unknown }).mediaDevices),
    pushManagerSupported: has(serviceWorker) && has((serviceWorker as Record<string, unknown> | undefined)?.pushManager),
    webTransportSupported: has((window as { WebTransport?: unknown }).WebTransport),
    wakeLockSupported: has((navigator as { wakeLock?: unknown }).wakeLock),
    webglSupported: has(window.WebGLRenderingContext),
    hasSecureContext: window.isSecureContext,
    crossOriginIsolated: window.crossOriginIsolated,
    fullscreenAvailable: document.fullscreenEnabled,
    notificationsSupported: has((window as { Notification?: unknown }).Notification),
  };
}

function readWebGLProfile(): RuntimeWebGLProfile {
  let context: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    const canvas = document.createElement("canvas");
    context =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ??
      (canvas.getContext("webgl") as WebGLRenderingContext | null);

    if (!context) {
      return { supported: false };
    }

    const viewport = context.getParameter(context.MAX_VIEWPORT_DIMS) as number[] | Int32Array;
    const maxTextureSize = context.getParameter(context.MAX_TEXTURE_SIZE) as number;
    const vendor = context.getParameter(context.VENDOR) as string;
    const renderer = context.getParameter(context.RENDERER) as string;
    const version = context.getParameter(context.VERSION) as string;

    return {
      supported: true,
      version,
      vendor,
      renderer,
      maxTextureSize: Number.isFinite(maxTextureSize) ? maxTextureSize : undefined,
      maxViewportWidth: Array.isArray(viewport) || ArrayBuffer.isView(viewport) ? Number(viewport[0] ?? 0) : undefined,
      maxViewportHeight: Array.isArray(viewport) || ArrayBuffer.isView(viewport) ? Number(viewport[1] ?? 0) : undefined,
    };
  } catch {
    return { supported: false };
  } finally {
    if (context) {
      const canvas = context.canvas as HTMLCanvasElement | null;
      if (canvas && canvas.parentElement) {
        canvas.parentElement.removeChild(canvas);
      }
    }
  }
}

function readPerformanceProfile(): RuntimePerformanceProfile {
  const estimateCpuBenchmark = () => {
    try {
      const iterations = 60_000;
      const start = performance.now();
      let value = 0;
      for (let i = 0; i < iterations; i += 1) {
        value += Math.sqrt(i);
      }
      const elapsed = performance.now() - start;
      if (elapsed <= 0) {
        return undefined;
      }
      return Math.max(1, Math.round((iterations / elapsed) * 100));
    } catch {
      return undefined;
    }
  };

  const nav = navigator;
  const cpuCores =
    typeof nav.hardwareConcurrency === "number"
      ? nav.hardwareConcurrency
      : null;
  const deviceMemoryGB =
    typeof (nav as { deviceMemory?: number }).deviceMemory === "number"
      ? (nav as { deviceMemory?: number }).deviceMemory
      : null;
  const performanceMemory =
    typeof (performance as { memory?: { jsHeapSizeLimit?: number; totalJSHeapSize?: number; usedJSHeapSize?: number } }).memory ===
    "object"
      ? (performance as { memory?: { jsHeapSizeLimit?: number; totalJSHeapSize?: number; usedJSHeapSize?: number } }).memory
      : null;

  return {
    cpuCores,
    deviceMemoryGB,
    cpuBenchmarkScore: estimateCpuBenchmark(),
    estimatedPerformanceClass: estimatePerformanceClass(cpuCores ?? null, deviceMemoryGB ?? null),
    platformHardwareConcurrency: typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null,
    runtimeMemory: performanceMemory
      ? {
          jsHeapSizeLimit: performanceMemory.jsHeapSizeLimit,
          totalJSHeapSize: performanceMemory.totalJSHeapSize,
          usedJSHeapSize: performanceMemory.usedJSHeapSize,
        }
      : null,
  };
}

function readLocationProfile(): RuntimeLocationProfile {
  const resolvedLanguages = (() => {
    try {
      const languagesGetter = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
      if (typeof languagesGetter !== "function") {
        return [];
      }
      return languagesGetter("language");
    } catch {
      return [];
    }
  })();

  return {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    timezoneOffsetMinutes: new Date().getTimezoneOffset(),
    locale: navigator.language,
    resolvedLanguages: safeStringArray(resolvedLanguages),
    pageVisibility: document.visibilityState,
    online: navigator.onLine,
    protocol: window.location.protocol,
    hostname: window.location.hostname,
    pathname: window.location.pathname,
    referrer: document.referrer,
  };
}

function readDisplayProfile(): RuntimeDisplayProfile {
  const orientation = (() => {
    const screenOrientation =
      (window.screen as unknown as { orientation?: { angle?: number; type?: string } }).orientation;
    if (screenOrientation && typeof screenOrientation.angle === "number") {
      return {
        angle: normalizeRuntimeNumber(screenOrientation.angle, 0),
        type: typeof screenOrientation.type === "string" ? screenOrientation.type : null,
      };
    }
    return {
      angle: 0,
      type: null,
    };
  })();

  return {
    orientation,
    colorDepth: Math.max(1, window.screen.colorDepth || 0),
    pixelDepth: Math.max(1, window.screen.pixelDepth || 0),
    outerWidth: Math.max(1, window.outerWidth || 0),
    outerHeight: Math.max(1, window.outerHeight || 0),
    innerWidth: Math.max(1, window.innerWidth || 0),
    innerHeight: Math.max(1, window.innerHeight || 0),
  };
}

function refreshBatteryProfile(): Promise<RuntimeBatteryProfile | undefined> {
  return new Promise((resolve) => {
    const nav = navigator as { getBattery?: () => Promise<{ charging?: boolean; level?: number; chargingTime?: number; dischargingTime?: number }> };
    const getBattery = nav.getBattery;
    if (typeof getBattery !== "function") {
      resolve({ supported: false });
      return;
    }

    getBattery()
      .then((manager) => {
        const battery: RuntimeBatteryProfile = {
          supported: true,
          charging: typeof manager.charging === "boolean" ? manager.charging : undefined,
          level:
            typeof manager.level === "number" ? Math.round(Math.max(0, Math.min(1, manager.level)) * 100) : undefined,
          chargingTime:
            typeof manager.chargingTime === "number" && Number.isFinite(manager.chargingTime)
              ? manager.chargingTime
              : undefined,
          dischargingTime:
            typeof manager.dischargingTime === "number" && Number.isFinite(manager.dischargingTime)
              ? manager.dischargingTime
              : undefined,
        };
        resolve(battery);
      })
      .catch(() => {
        resolve({ supported: true });
      });
  });
}

function hydrateAsyncRuntimeProfile(): void {
  if (runtimeDeviceProfileAsyncRunning) {
    return;
  }
  const now = Date.now();
  if (runtimeDeviceProfileAsyncAt && now - runtimeDeviceProfileAsyncAt < RUNTIME_DEVICE_PROFILE_ASYNC_TTL_MS) {
    return;
  }

  runtimeDeviceProfileAsyncRunning = true;
  runtimeDeviceProfileAsyncAt = now;

  const clientHints = readClientHintsProfile();
  const colorProfile = readColorProfile();
  const capabilities = readCapabilitiesProfile();
  const webgl = readWebGLProfile();
  const performanceProfile = readPerformanceProfile();
  const location = readLocationProfile();
  const display = readDisplayProfile();
  const clipboard = readClipboardProfile();
  const media = readMediaProfile();

  runtimeDeviceProfileExtras = {
    ...runtimeDeviceProfileExtras,
    clientHints,
    colorProfile,
    capabilities,
    webgl,
    performanceProfile,
    location,
    display,
  };

  void Promise.all([
    refreshBatteryProfile(),
    readStorageProfile(),
  ])
    .then(([battery, storage]) => {
      runtimeDeviceProfileExtras.battery = battery;
      runtimeDeviceProfileExtras.resourceProfile = {
        ...runtimeDeviceProfileExtras.resourceProfile,
        clipboard,
        media,
        storage,
        documentMeta: safeDocumentMeta(),
      };
      const mergedProfile = mergeWithDeviceProfileCache(computeRuntimeDeviceProfile());
      emitRuntimeDeviceProfileEvent(mergedProfile);
      logRuntimeDeviceProfileDetected(mergedProfile, "async");
      log.debug("runtime_device_profile_async", {
        hasClientHints: Boolean(clientHints.mobile || clientHints.platform || clientHints.model),
        hasBattery: Boolean(battery?.supported),
        hasWebGL: Boolean(webgl?.supported),
        hasStorageQuota: Boolean(storage?.estimatedQuotaBytes || storage?.estimatedUsageBytes),
        mediaCodecs: media?.codecs?.length || 0,
      });
    })
    .catch(() => {
      runtimeDeviceProfileExtras.resourceProfile = {
        ...runtimeDeviceProfileExtras.resourceProfile,
        clipboard,
        media,
        documentMeta: safeDocumentMeta(),
      };
      const mergedProfile = mergeWithDeviceProfileCache(computeRuntimeDeviceProfile());
      emitRuntimeDeviceProfileEvent(mergedProfile);
      logRuntimeDeviceProfileDetected(mergedProfile, "async_fallback");
    })
    .finally(() => {
      runtimeDeviceProfileAsyncRunning = false;
      runtimeDeviceProfileAsyncAt = Date.now();
    });
}

function computeRuntimeDeviceProfile(): RuntimeDeviceProfile {
  const now = Date.now();
  const navigatorRef = window.navigator;
  const userAgent = typeof navigatorRef.userAgent === "string" ? navigatorRef.userAgent : "";
  const ua = userAgent.toLowerCase();

  const hasCoarsePointer = safeMatchMedia("(pointer: coarse)");
  const hasFinePointer = safeMatchMedia("(pointer: fine)");
  const hasPointer = !safeMatchMedia("(pointer: none)");
  const hasHover = safeMatchMedia("(hover: hover)");
  const hasAnyPointerFine = safeMatchMedia("(any-pointer: fine)");
  const hasAnyPointerCoarse = safeMatchMedia("(any-pointer: coarse)");
  const anyHover = safeMatchMedia("(any-hover: hover)");
  const anyNoHover = safeMatchMedia("(any-hover: none)");
  const hasTouchEvents = "ontouchstart" in window;
  const maxTouchPoints = Math.max(
    0,
    typeof navigatorRef.maxTouchPoints === "number" ? navigatorRef.maxTouchPoints : 0,
  );
  const isTouchDevice = maxTouchPoints > 0 || hasTouchEvents || hasCoarsePointer;

  const viewportWidth = Math.max(1, window.innerWidth || window.document.documentElement?.clientWidth || 0);
  const viewportHeight = Math.max(1, window.innerHeight || window.document.documentElement?.clientHeight || 0);
  const orientation: RuntimeDeviceOrientation = viewportWidth >= viewportHeight ? "landscape" : "portrait";

  let pointerMode: RuntimePointerMode = "unknown";
  if (hasCoarsePointer && hasFinePointer) {
    pointerMode = "mixed";
  } else if (hasFinePointer) {
    pointerMode = "fine";
  } else if (hasCoarsePointer) {
    pointerMode = "coarse";
  } else if (!hasPointer) {
    pointerMode = "none";
  }

  const prefersReducedMotion = (() => {
    if (!window.matchMedia) {
      return false;
    }
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return false;
    }
  })();

  const prefersContrast = (() => {
    if (!window.matchMedia) {
      return "custom" as const;
    }
    try {
      if (window.matchMedia("(prefers-contrast: more)").matches) {
        return "more" as const;
      }
      if (window.matchMedia("(prefers-contrast: less)").matches) {
        return "less" as const;
      }
      if (window.matchMedia("(prefers-contrast: no-preference)").matches) {
        return "no-preference" as const;
      }
    } catch {
      return "custom" as const;
    }
    return "custom" as const;
  })();

  const standaloneViaNavigator = (() => {
    const navigatorAny = navigator as unknown as { standalone?: boolean };
    if (typeof navigatorAny.standalone === "boolean") {
      return navigatorAny.standalone;
    }
    return false;
  })();

  const connection = (navigatorRef as { connection?: {
    effectiveType?: string;
    type?: string;
    downlink?: number;
    rtt?: number;
    saveData?: boolean;
  } }).connection;

  return {
    asOf: now,
    viewport: {
      width: viewportWidth,
      height: viewportHeight,
      orientation,
    },
    screen: {
      width: Math.max(1, window.screen.width),
      height: Math.max(1, window.screen.height),
      availWidth: Math.max(1, window.screen.availWidth),
      availHeight: Math.max(1, window.screen.availHeight),
      colorDepth: Math.max(1, window.screen.colorDepth || 0),
      pixelDepth: Math.max(1, window.screen.pixelDepth || 0),
    },
    device: {
      isTouchDevice,
      hasFinePointer,
      hasCoarsePointer,
      hasHover,
      hasPointer,
      hasAnyPointerFine,
      hasAnyPointerCoarse,
      anyHover,
      anyNoHover,
      pointerMode,
      maxTouchPoints,
      supportsTouchEvents: hasTouchEvents,
      prefersReducedMotion,
      prefersContrast: normalizeContrastPreference(prefersContrast),
      pixelRatio: normalizeRuntimeNumber(window.devicePixelRatio, 1),
      dpr: normalizeRuntimeNumber(window.devicePixelRatio, 1),
      devicePixelRatio: normalizeRuntimeNumber(window.devicePixelRatio, 1),
      isMobileLikely: (viewportWidth <= 800 && !hasHover) || isTouchDevice || hasCoarsePointer,
      isDesktopLikely: !isTouchDevice && hasFinePointer && hasHover,
      isMouseLikely: hasFinePointer,
      isStandalone: standaloneViaNavigator || safeMatchMedia("(display-mode: standalone)") || false,
    },
    os: {
      userAgent,
      platform: navigatorRef.platform || "",
      vendor: navigatorRef.vendor || "",
      language: navigatorRef.language || "",
      languages: [...(navigatorRef.languages || [])],
      timezoneOffsetMinutes: new Date().getTimezoneOffset(),
      isWindows: ua.includes("win") || ua.includes("windows"),
      isMac: ua.includes("mac") || ua.includes("macintosh"),
      isIos: /iphone|ipad|ipod/.test(ua),
      isAndroid: ua.includes("android"),
      browser: normalizeBrowserFamily(userAgent),
      online: navigator.onLine,
      cookieEnabled: navigator.cookieEnabled,
      hardwareConcurrency:
        typeof navigatorRef.hardwareConcurrency === "number" ? navigatorRef.hardwareConcurrency : null,
      deviceMemory:
        typeof (navigatorRef as { deviceMemory?: number }).deviceMemory === "number"
          ? normalizeRuntimeNumber((navigatorRef as { deviceMemory?: number }).deviceMemory)
          : null,
    },
    network: {
      type: (connection?.type ?? "") as string,
      effectiveType: (connection?.effectiveType ?? "") as string,
      downlink: normalizeRuntimeNumber(connection?.downlink),
      rtt: normalizeRuntimeNumber(connection?.rtt),
      saveData: connection?.saveData === true,
    },
  };
}

function getDeviceProfileSnapshot(): RuntimeDeviceProfile {
  const profile = computeRuntimeDeviceProfile();
  const mergedProfile = mergeWithDeviceProfileCache(profile);
  if (!runtimeDeviceProfileSyncLogged) {
    runtimeDeviceProfileSyncLogged = true;
    logRuntimeDeviceProfileDetected(mergedProfile, "sync_snapshot");
  }
  hydrateAsyncRuntimeProfile();
  return mergedProfile;
}

function installRuntimeDeviceProfileListeners(): void {
  if (hasRuntimeDeviceListeners || typeof window === "undefined") {
    return;
  }
  hasRuntimeDeviceListeners = true;

  const refresh = () => {
    if (!authStore) {
      return;
    }
    updateRuntimeGlobal(authStore.state);
  };

  window.addEventListener("resize", refresh, { passive: true });
  window.addEventListener("orientationchange", refresh);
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
  const deviceProfile = getDeviceProfileSnapshot();
  target.__SUNCOAST_RUNTIME__.deviceProfile = deviceProfile;
  target.__SUNCOAST_RUNTIME__.displayProfile = deviceProfile;
  target.__SUNCOAST_RUNTIME__.getDeviceProfile = getRuntimeDeviceProfileSnapshot;
  target.__SUNCOAST_RUNTIME__.getDisplayProfile = getRuntimeDisplayProfileSnapshot;
  if (target.__SUNCOAST_AUTH__) {
    target.__SUNCOAST_RUNTIME__.authApi = target.__SUNCOAST_AUTH__;
  }

  emitRuntimeDeviceProfileEvent(deviceProfile);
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

  installRuntimeDeviceProfileListeners();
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
