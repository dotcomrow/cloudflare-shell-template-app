"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JsonObject } from "@dotcomrow/shell-contract";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig, AuthState } from "@lib/auth/types";
import {
  installBrowserNotificationRuntime,
  type BrowserNotificationEnrollmentState,
} from "@lib/notifications/browser-runtime";
import {
  getSharedShellGraphqlTransport,
  refreshSharedShellGraphqlConnectionContext,
} from "@lib/cms/modules/shared-shell-graphql-transport";
import type { WidgetDockPosition } from "./FloatingWidgetDock";
import {
  BrowserNotificationRequestError,
  backendStatusRequiresBrowserSubscriptionRenewal,
  browserSubscriptionRegistrationEmail,
  browserSubscriptionRecoveryAction,
  browserSubscriptionRetryDelayMs,
  isValidBrowserNotificationEmail,
  parseRetryAfterMs,
  shouldAttemptBrowserSubscriptionKeepAlive,
  shouldAttemptBrowserSubscriptionStartupRecovery,
  shouldEnableBrowserNotificationSubscribe,
  shouldReplaceBrowserSubscriptionAfterRegistrationFailure,
} from "./browserNotificationRetry";
import { formatShellUiText, getShellUiText, type ShellUiTextOverrides } from "./shellUiText";
import {
  BROWSER_SUBSCRIPTION_RECONCILE_OPERATION,
  BROWSER_SUBSCRIPTION_RECONCILE_OPERATION_NAME,
  BROWSER_SUBSCRIPTION_RESOLVE_OPERATION,
  BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
  BROWSER_SUBSCRIPTION_UPSERT_OPERATION,
  BROWSER_SUBSCRIPTION_UPSERT_OPERATION_NAME,
} from "./graphql/browser-subscription-operations";

type NotificationPermissionValue = NotificationPermission | "unsupported";
type RegistrationStatus = "not_attempted" | "registered" | "failed" | "disabled";
type EmailValidationStatus = "pending" | "validated" | "failed" | "expired" | null;
type NotificationChannel = "browser_push" | "email" | "sms";
type FallbackChannel = "email" | "sms";
type NotificationLinkIdentityType = "authenticated_user" | "browser_link";

type NotificationLinkSettings = {
  persistent: boolean;
  display_name: string;
  identity_type: NotificationLinkIdentityType;
  identity_key: string;
  updated_at: string;
};

type BrowserPushState = {
  supported: boolean;
  available: boolean;
  reason: string;
  fallback_required: boolean;
  fallback_reason: string | null;
  permission: NotificationPermissionValue;
  secure_context: boolean;
  service_worker_supported: boolean;
  push_manager_supported: boolean;
  notification_supported: boolean;
  service_worker_ready: boolean;
  browser_installation_id: string;
  subscription_id: string | null;
  registration_status: RegistrationStatus;
  registration_error: string | null;
  disabled_by_user: boolean;
  routine_notifications_enabled: boolean;
  email_validation_id: string | null;
  email_validation_status: EmailValidationStatus;
  email_validation_checked_at: string | null;
  email_validation_error: string | null;
};

type NotificationUserHint = {
  user_id: string;
  email: string;
  phone: string;
  display_name: string;
};

type BrowserNotificationContext = {
  context_id: string;
  thread_id: string;
  requested_at: string;
  preferred_channels: NotificationChannel[];
  fallback_channels: FallbackChannel[];
  user: NotificationUserHint;
  browser_push: BrowserPushState;
  notification_link: NotificationLinkSettings;
};

type BrowserNotificationState = {
  status: "checking" | "ready" | "needs_permission" | "blocked" | "unsupported" | "auth_required" | "error" | "disabled";
  user: NotificationUserHint;
  browser_push: BrowserPushState;
  updated_at: string;
};

type BrowserNotificationSupport = {
  supported: boolean;
  available: boolean;
  fallback_required: boolean;
  fallback_reason: string | null;
  permission: NotificationPermissionValue;
  secure_context: boolean;
  service_worker_supported: boolean;
  push_manager_supported: boolean;
  notification_supported: boolean;
  service_worker_ready: boolean;
  registration_status: RegistrationStatus;
  registration_error: string | null;
};

type BrowserNotificationApi = {
  getState: () => BrowserNotificationState;
  getEnrollment: () => BrowserNotificationEnrollmentState;
  getSupport: () => BrowserNotificationSupport;
  getContext: (input?: { threadId?: string; fallbackChannels?: FallbackChannel[] }) => BrowserNotificationContext;
  ensureRegistered: () => Promise<BrowserNotificationState>;
  requestPermissionAndRegister: () => Promise<BrowserNotificationState>;
  enroll: (input: { email: string; tags?: string[] }) => Promise<BrowserNotificationState>;
  setRoutineNotificationsEnabled: (enabled: boolean) => Promise<BrowserNotificationState>;
  subscribe: (listener: (state: BrowserNotificationState) => void) => () => void;
};

type GraphQlEnvelope<TData> = {
  data?: TData;
  errors?: Array<{ message?: string }>;
};

type BrowserPushSubscriptionJson = {
  endpoint?: string;
  expirationTime?: number | null;
  keys?: Record<string, string>;
};

class BrowserSubscriptionRenewalRequiredError extends Error {
  readonly backendStatus: string;

  constructor(backendStatus: string) {
    super(`Browser subscription must be renewed because the backend status is ${backendStatus}.`);
    this.name = "BrowserSubscriptionRenewalRequiredError";
    this.backendStatus = backendStatus;
  }
}

const SERVICE_WORKER_PATH = "/sw.js";
const SERVICE_WORKER_UPDATE_TIMEOUT_MS = 8000;
const SERVICE_WORKER_PREPARATION_RETRY_MS = 1000;
const SERVICE_WORKER_PREPARATION_RETRY_MAX_MS = 15000;
const BROWSER_SUBSCRIPTION_KEEP_ALIVE_INITIAL_DELAY_MS = 5000;
const BROWSER_SUBSCRIPTION_KEEP_ALIVE_INTERVAL_MS = 15 * 60_000;
const BROWSER_SUBSCRIPTION_CHANGED_MESSAGE = "suncoast-shell:browser-subscription-changed";
const BROWSER_SUBSCRIPTION_LOOKUP_RETRY_DELAYS_MS = [0, 250, 750] as const;
const BROWSER_PUSH_PUBLIC_KEY_ENDPOINT = "/api/notifications/browser-push-public-key";
const BROWSER_SUBSCRIPTION_ENDPOINT = "/api/notifications/browser-subscriptions";
const BROWSER_SUBSCRIPTION_GRAPHQL_TARGET = "platform-graphql";
const INSTALLATION_ID_STORAGE_KEY = "suncoast:shell:browser-notifications:installation-id:v1";
const BROWSER_ID_COOKIE_NAME = "suncoast_browser_id";
const BROWSER_ID_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
const SUBSCRIPTION_ID_STORAGE_KEY = "suncoast:shell:browser-notifications:subscription-id:v1";
const STATE_STORAGE_KEY = "suncoast:shell:browser-notifications:state:v1";
const DISABLED_BY_USER_STORAGE_KEY = "suncoast:shell:browser-notifications:disabled-by-user:v1";
const LINK_SETTINGS_STORAGE_KEY = "suncoast:shell:browser-notifications:link-settings:v1";
const FALLBACK_CHANNELS: FallbackChannel[] = [];

const initialAuthState: AuthState = {
  status: "idle",
  isAuthenticated: false,
  accessToken: "",
  idToken: "",
  refreshToken: "",
  expiresAt: null,
  profile: null,
  error: null,
};

const initialBrowserPushState: BrowserPushState = withFallbackState({
  supported: false,
  available: false,
  reason: "not_checked",
  permission: "unsupported",
  secure_context: false,
  service_worker_supported: false,
  push_manager_supported: false,
  notification_supported: false,
  service_worker_ready: false,
  browser_installation_id: "",
  subscription_id: null,
  registration_status: "not_attempted",
  registration_error: null,
  disabled_by_user: false,
  routine_notifications_enabled: true,
  email_validation_id: null,
  email_validation_status: null,
  email_validation_checked_at: null,
  email_validation_error: null,
});

const initialNotificationLinkSettings: NotificationLinkSettings = {
  persistent: false,
  display_name: "",
  identity_type: "browser_link",
  identity_key: "",
  updated_at: "",
};

const initialBrowserNotificationState: BrowserNotificationState = {
  status: "unsupported",
  user: readUserHint(initialAuthState),
  browser_push: initialBrowserPushState,
  updated_at: "",
};

function normalizePosition(value: string | null | undefined): WidgetDockPosition {
  const normalized = (value ?? "").trim().toLowerCase();
  if (
    normalized === "top-right" ||
    normalized === "top-left" ||
    normalized === "bottom-right" ||
    normalized === "bottom-left"
  ) {
    return normalized;
  }
  return "top-right";
}

function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return fallback;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function createUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function readStorageValue(key: string): string {
  if (typeof window === "undefined") {
    return "";
  }
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStorageValue(key: string, value: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage policies.
  }
}

function removeStorageValue(key: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage policies.
  }
}

function readStorageRecord(key: string): Record<string, unknown> | null {
  const raw = readStorageValue(key);
  if (!raw) {
    return null;
  }
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeStorageRecord(key: string, value: Record<string, unknown>): void {
  writeStorageValue(key, JSON.stringify(value));
}

function getOrCreateInstallationId(): string {
  if (typeof window === "undefined") {
    return "";
  }
  const existing = readStorageValue(INSTALLATION_ID_STORAGE_KEY);
  if (existing) {
    document.cookie = `${BROWSER_ID_COOKIE_NAME}=${encodeURIComponent(existing)}; Path=/; Max-Age=${BROWSER_ID_COOKIE_MAX_AGE_SECONDS}; SameSite=Strict${window.isSecureContext ? "; Secure" : ""}`;
    return existing;
  }
  const next = createUuid();
  writeStorageValue(INSTALLATION_ID_STORAGE_KEY, next);
  document.cookie = `${BROWSER_ID_COOKIE_NAME}=${encodeURIComponent(next)}; Path=/; Max-Age=${BROWSER_ID_COOKIE_MAX_AGE_SECONDS}; SameSite=Strict${window.isSecureContext ? "; Secure" : ""}`;
  return next;
}

function notificationsDisabledByUser(): boolean {
  return readStorageValue(DISABLED_BY_USER_STORAGE_KEY) === "true";
}

function fallbackReasonForBrowserPush(state: Omit<BrowserPushState, "fallback_required" | "fallback_reason">): string | null {
  if (state.available) {
    return null;
  }
  if (state.disabled_by_user || state.reason === "disabled_by_user") {
    return "disabled_by_user";
  }
  if (!state.secure_context) {
    return "insecure_context";
  }
  if (!state.notification_supported) {
    return "notifications_api_unsupported";
  }
  if (!state.service_worker_supported) {
    return "service_worker_unsupported";
  }
  if (!state.push_manager_supported) {
    return "push_manager_unsupported";
  }
  if (state.permission === "denied") {
    return "permission_denied";
  }
  if (state.permission === "default") {
    return "permission_not_requested";
  }
  if (state.registration_status === "failed") {
    return state.reason || "browser_push_registration_failed";
  }
  return state.reason || "browser_push_unavailable";
}

function withFallbackState(
  state: Omit<BrowserPushState, "fallback_required" | "fallback_reason"> | BrowserPushState,
): BrowserPushState {
  const base = state as Omit<BrowserPushState, "fallback_required" | "fallback_reason">;
  const fallbackReason = fallbackReasonForBrowserPush(base);
  return {
    ...base,
    fallback_required: Boolean(fallbackReason),
    fallback_reason: fallbackReason,
  };
}

function base64UrlToArrayBuffer(value: string): ArrayBuffer {
  const padded = `${value}${"=".repeat((4 - value.length % 4) % 4)}`;
  const normalized = padded.replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(normalized);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output.buffer;
}

function parseJwtPayload(token: string): Record<string, unknown> {
  try {
    const [, payload] = token.split(".");
    if (!payload) {
      return {};
    }
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = window.atob(`${normalized}${"=".repeat((4 - normalized.length % 4) % 4)}`);
    return asRecord(JSON.parse(decoded)) ?? {};
  } catch {
    return {};
  }
}

function readHasuraClaims(payload: Record<string, unknown>): Record<string, unknown> | null {
  const direct = payload["https://hasura.io/jwt/claims"];
  if (typeof direct === "string") {
    try {
      return asRecord(JSON.parse(direct));
    } catch {
      return null;
    }
  }
  return asRecord(direct);
}

function stringFromRecords(records: Array<Record<string, unknown> | null | undefined>, keys: string[]): string {
  for (const record of records) {
    if (!record) {
      continue;
    }
    for (const key of keys) {
      const value = asString(record[key]);
      if (value) {
        return value;
      }
    }
  }
  return "";
}

function readUserHint(authState: AuthState): NotificationUserHint {
  const tokenPayload = parseJwtPayload(authState.accessToken || authState.idToken || "");
  const hasuraClaims = readHasuraClaims(tokenPayload);
  const profile = authState.profile as Record<string, unknown> | null;
  const records = [hasuraClaims, tokenPayload, profile];
  const email = stringFromRecords(records, ["email", "user_email", "mail"]);
  const preferredUsername = stringFromRecords(records, ["preferred_username", "username"]);
  return {
    user_id: stringFromRecords(records, ["suncoast_identity_id", "x-hasura-user-id", "sub", "user_id", "userId", "id"]),
    email: email || (preferredUsername.includes("@") ? preferredUsername : ""),
    phone: stringFromRecords(records, ["phone_number", "phoneNumber", "phone", "mobile", "mobile_phone"]),
    display_name: stringFromRecords(records, ["name", "display_name", "displayName"]) || preferredUsername,
  };
}

function authenticatedLinkDisplayName(user: NotificationUserHint): string {
  return user.display_name || user.email || user.user_id || "Signed-in user";
}

function linkIdentityKey(user: NotificationUserHint, browserInstallationId: string, isAuthenticated: boolean): string {
  if (isAuthenticated) {
    return user.user_id || user.email || browserInstallationId;
  }
  return browserInstallationId;
}

function normalizeNotificationLinkSettings(
  value: Record<string, unknown> | NotificationLinkSettings | null | undefined,
  user: NotificationUserHint,
  browserInstallationId: string,
  isAuthenticated: boolean,
): NotificationLinkSettings {
  const record = asRecord(value) ?? {};
  const identityType: NotificationLinkIdentityType = isAuthenticated ? "authenticated_user" : "browser_link";
  const identityKey = linkIdentityKey(user, browserInstallationId, isAuthenticated);
  const persistent = record.persistent === true;
  const storedDisplayName = asString(record.display_name);
  const matchesCurrentIdentity = record.identity_type === identityType &&
    asString(record.identity_key) === identityKey;
  const displayName = (persistent || matchesCurrentIdentity) && storedDisplayName
    ? storedDisplayName
    : isAuthenticated
      ? user.email
      : record.identity_type === "browser_link"
        ? storedDisplayName
        : "";
  return {
    persistent,
    display_name: displayName,
    identity_type: identityType,
    identity_key: identityKey,
    updated_at: asString(record.updated_at) || new Date().toISOString(),
  };
}

function readNotificationLinkSettings(
  user: NotificationUserHint,
  browserInstallationId: string,
  isAuthenticated: boolean,
): NotificationLinkSettings {
  return normalizeNotificationLinkSettings(
    readStorageRecord(LINK_SETTINGS_STORAGE_KEY),
    user,
    browserInstallationId,
    isAuthenticated,
  );
}

function writeNotificationLinkSettings(settings: NotificationLinkSettings): void {
  writeStorageRecord(LINK_SETTINGS_STORAGE_KEY, settings);
}

function notificationLinkMetadata(
  settings: NotificationLinkSettings,
  user: NotificationUserHint,
  browserInstallationId: string,
  isAuthenticated: boolean,
): Record<string, unknown> {
  const normalized = normalizeNotificationLinkSettings(settings, user, browserInstallationId, isAuthenticated);
  return {
    persistent: normalized.persistent,
    display_name: normalized.display_name || undefined,
    identity_type: normalized.identity_type,
    identity_key: normalized.identity_key,
    browser_installation_id: browserInstallationId || undefined,
    user_id: user.user_id || undefined,
    user_email: user.email || undefined,
    updated_at: new Date().toISOString(),
  };
}

function browserSubscriptionEmailFromLink(
  user: NotificationUserHint,
  linkMetadata: Record<string, unknown>,
): string {
  return browserSubscriptionRegistrationEmail({
    profileEmail: user.email,
    linkPersistent: linkMetadata.persistent === true,
    linkDisplayName: asString(linkMetadata.display_name),
  });
}

function createBaseBrowserPushState(): BrowserPushState {
  const notificationSupported = typeof window !== "undefined" && "Notification" in window;
  const permission = notificationSupported ? Notification.permission : "unsupported";
  const disabledByUser = notificationsDisabledByUser();
  const subscriptionId = disabledByUser ? null : readStorageValue(SUBSCRIPTION_ID_STORAGE_KEY) || null;
  return withFallbackState({
    supported: false,
    available: false,
    reason: disabledByUser ? "disabled_by_user" : "not_checked",
    permission,
    secure_context: typeof window !== "undefined" ? Boolean(window.isSecureContext) : false,
    service_worker_supported: typeof navigator !== "undefined" && "serviceWorker" in navigator,
    push_manager_supported: typeof window !== "undefined" && "PushManager" in window,
    notification_supported: notificationSupported,
    service_worker_ready: false,
    browser_installation_id: getOrCreateInstallationId(),
    subscription_id: subscriptionId,
    registration_status: disabledByUser ? "disabled" : subscriptionId ? "registered" : "not_attempted",
    registration_error: null,
    disabled_by_user: disabledByUser,
    routine_notifications_enabled: true,
    email_validation_id: null,
    email_validation_status: null,
    email_validation_checked_at: null,
    email_validation_error: null,
  });
}

function emailValidationStateFromResponse(
  body: Record<string, unknown>,
  current: BrowserPushState,
): Pick<BrowserPushState, "email_validation_id" | "email_validation_status" | "email_validation_checked_at" | "email_validation_error"> {
  const rawStatus = asString(body.email_validation_status).toLowerCase();
  const status: EmailValidationStatus = rawStatus === "pending" || rawStatus === "validated" || rawStatus === "failed" || rawStatus === "expired"
    ? rawStatus
    : current.email_validation_status;
  return {
    email_validation_id: asString(body.email_validation_id) || current.email_validation_id,
    email_validation_status: status,
    email_validation_checked_at: asString(body.email_validation_checked_at) || current.email_validation_checked_at,
    email_validation_error: asString(body.email_validation_error) || null,
  };
}

function routineNotificationsEnabledFromResponse(body: Record<string, unknown>, current: boolean): boolean {
  return typeof body.routine_notifications_enabled === "boolean"
    ? body.routine_notifications_enabled
    : current;
}

function statusForBrowserPushState(state: BrowserPushState): BrowserNotificationState["status"] {
  if (state.disabled_by_user || state.reason === "disabled_by_user") {
    return "disabled";
  }
  if (!browserPushPlatformSupported(state)) {
    return "unsupported";
  }
  if (state.available) {
    return "ready";
  }
  if (state.permission === "denied") {
    return "blocked";
  }
  if (state.permission === "default") {
    return "needs_permission";
  }
  if (state.registration_status === "failed") {
    return "error";
  }
  return "checking";
}

function isIosLikeBrowserPlatform(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  const userAgent = navigator.userAgent || "";
  const platform = navigator.platform || "";
  return /iP(?:hone|ad|od)/.test(userAgent) || (platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isInstalledWebAppDisplayMode(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  const standaloneNavigator = navigator as Navigator & { standalone?: boolean };
  return Boolean(
    standaloneNavigator.standalone ||
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.matchMedia?.("(display-mode: fullscreen)").matches,
  );
}

function browserPushPlatformSupported(state: BrowserPushState): boolean {
  const hasBrowserPushApis = state.secure_context &&
    state.notification_supported &&
    state.service_worker_supported &&
    state.push_manager_supported;
  if (!hasBrowserPushApis) {
    return false;
  }
  return !isIosLikeBrowserPlatform() || isInstalledWebAppDisplayMode();
}

function createState(browserPush: BrowserPushState, authState: AuthState): BrowserNotificationState {
  return {
    status: statusForBrowserPushState(browserPush),
    user: readUserHint(authState),
    browser_push: withFallbackState(browserPush),
    updated_at: new Date().toISOString(),
  };
}

function supportFromState(state: BrowserNotificationState): BrowserNotificationSupport {
  return {
    supported: state.browser_push.supported,
    available: state.browser_push.available,
    fallback_required: state.browser_push.fallback_required,
    fallback_reason: state.browser_push.fallback_reason,
    permission: state.browser_push.permission,
    secure_context: state.browser_push.secure_context,
    service_worker_supported: state.browser_push.service_worker_supported,
    push_manager_supported: state.browser_push.push_manager_supported,
    notification_supported: state.browser_push.notification_supported,
    service_worker_ready: state.browser_push.service_worker_ready,
    registration_status: state.browser_push.registration_status,
    registration_error: state.browser_push.registration_error,
  };
}

function contextFromState(state: BrowserNotificationState, input?: { threadId?: string; fallbackChannels?: FallbackChannel[] }): BrowserNotificationContext {
  const contextId = createUuid();
  const fallbackChannels = Array.isArray(input?.fallbackChannels) ? input.fallbackChannels : FALLBACK_CHANNELS;
  const notificationLink = readNotificationLinkSettings(
    state.user,
    state.browser_push.browser_installation_id,
    Boolean(state.user.user_id || state.user.email),
  );
  return {
    context_id: contextId,
    thread_id: input?.threadId || `shell-browser-notifications:${contextId}`,
    requested_at: new Date().toISOString(),
    preferred_channels: state.browser_push.available ? ["browser_push", ...fallbackChannels] : [...fallbackChannels],
    fallback_channels: fallbackChannels,
    user: state.user,
    browser_push: { ...state.browser_push },
    notification_link: notificationLink,
  };
}

function buildBrowserCapabilityPayload(
  browserPush: BrowserPushState,
  user: NotificationUserHint,
  isAnonymous: boolean,
  linkSettings: NotificationLinkSettings,
  subscription?: BrowserPushSubscriptionJson & { endpoint?: string },
): Record<string, unknown> {
  const normalizedBrowserPush = withFallbackState(browserPush);
  const linkMetadata = notificationLinkMetadata(
    linkSettings,
    user,
    normalizedBrowserPush.browser_installation_id,
    !isAnonymous,
  );
  const registrationEmail = browserSubscriptionEmailFromLink(user, linkMetadata);
  const payload: Record<string, unknown> = {
    source: "suncoast-shell-app",
    browser_subscription_id: normalizedBrowserPush.subscription_id || undefined,
    browser_installation_id: normalizedBrowserPush.browser_installation_id,
    user_id: user.user_id || undefined,
    user_email: registrationEmail || undefined,
    user_phone: user.phone || undefined,
    user_agent: window.navigator.userAgent,
    permission: normalizedBrowserPush.permission,
    supported: normalizedBrowserPush.supported,
    fallback_channels: FALLBACK_CHANNELS,
    metadata: {
      notification_link: linkMetadata,
    },
    capabilities: {
      source: "suncoast-shell-app",
      subscription_id: normalizedBrowserPush.subscription_id,
      browser_installation_id: normalizedBrowserPush.browser_installation_id,
      supported: normalizedBrowserPush.supported,
      available: normalizedBrowserPush.available,
      reason: normalizedBrowserPush.reason,
      fallback_required: normalizedBrowserPush.fallback_required,
      fallback_reason: normalizedBrowserPush.fallback_reason,
      permission: normalizedBrowserPush.permission,
      secure_context: normalizedBrowserPush.secure_context,
      service_worker_supported: normalizedBrowserPush.service_worker_supported,
      push_manager_supported: normalizedBrowserPush.push_manager_supported,
      notification_supported: normalizedBrowserPush.notification_supported,
      service_worker_ready: normalizedBrowserPush.service_worker_ready,
      registration_status: normalizedBrowserPush.registration_status,
      registration_error: normalizedBrowserPush.registration_error,
      disabled_by_user: normalizedBrowserPush.disabled_by_user,
      notification_link: linkMetadata,
      anonymous: isAnonymous,
      path: window.location.pathname,
      origin: window.location.origin,
      user_agent: window.navigator.userAgent,
    },
  };

  if (subscription?.endpoint) {
    payload.subscription = {
      endpoint: subscription.endpoint,
      expirationTime: subscription.expirationTime ?? null,
      keys: {
        p256dh: subscription.keys?.p256dh,
        auth: subscription.keys?.auth,
      },
    };
  }

  return payload;
}

async function requestJson<TResponse>(url: string, init?: RequestInit): Promise<TResponse> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...init?.headers,
    },
  });
  const responseText = await response.text();
  let payload: (GraphQlEnvelope<TResponse> & { error?: string; code?: string }) | Record<string, never> = {};
  if (responseText.trim()) {
    try {
      payload = JSON.parse(responseText) as GraphQlEnvelope<TResponse> & { error?: string; code?: string };
    } catch (error) {
      if (!response.ok) {
        throw new BrowserNotificationRequestError(
          `Request failed with HTTP ${response.status}.`,
          response.status,
          parseRetryAfterMs(response.headers.get("retry-after")),
        );
      }
      throw error;
    }
  }
  if (!response.ok) {
    throw new BrowserNotificationRequestError(
      payload.error || `Request failed with HTTP ${response.status}.`,
      response.status,
      parseRetryAfterMs(response.headers.get("retry-after")),
      asString(payload.code) || undefined,
    );
  }
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((entry) => entry.message).filter(Boolean).join("; "));
  }
  return payload as TResponse;
}

async function postJson<TResponse>(url: string, body: Record<string, unknown>): Promise<TResponse> {
  return requestJson<TResponse>(url, {
    method: "POST",
    headers: { "x-suncoast-browser-request": "1" },
    body: JSON.stringify(body),
  });
}

async function patchJson<TResponse>(url: string, body: Record<string, unknown>): Promise<TResponse> {
  return requestJson<TResponse>(url, {
    method: "PATCH",
    headers: { "x-suncoast-browser-request": "1" },
    body: JSON.stringify(body),
  });
}

async function requestBrowserSubscriptionActionOverSharedWebSocket<TResponse>(input: {
  document: string;
  operationName: string;
  body: Record<string, unknown>;
}): Promise<TResponse> {
  const transport = getSharedShellGraphqlTransport();
  if (!transport) {
    throw new Error("The shared shell GraphQL WebSocket is not initialized.");
  }
  const result = await transport.execute({
    target: BROWSER_SUBSCRIPTION_GRAPHQL_TARGET,
    document: input.document,
    operationName: input.operationName,
    variables: { input: { body: input.body as JsonObject } },
    cacheMode: "bypass",
    timeoutMs: 15_000,
    transport: "websocket",
  });
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  if (result.value.errors?.length) {
    throw new Error(result.value.errors.map((entry) => entry.message).filter(Boolean).join("; "));
  }
  const data = asRecord(result.value.data) ?? {};
  const payload = data.shellNotificationAction;
  if (payload === undefined || payload === null) {
    throw new Error("The browser subscription WebSocket action returned an empty response.");
  }
  return payload as TResponse;
}

function isMissingBrowserSubscriptionError(error: unknown): boolean {
  return error instanceof BrowserNotificationRequestError && error.status === 404;
}

function browserSubscriptionDetailsEndpoint(subscriptionId: string, browserInstallationId: string): string {
  const query = new URLSearchParams({ browser_installation_id: browserInstallationId });
  return `${BROWSER_SUBSCRIPTION_ENDPOINT}/${encodeURIComponent(subscriptionId)}?${query.toString()}`;
}

function browserSubscriptionPreferenceEndpoint(subscriptionId: string): string {
  return `${BROWSER_SUBSCRIPTION_ENDPOINT}/${encodeURIComponent(subscriptionId)}`;
}

function pushSubscriptionPayload(subscription: PushSubscription): BrowserPushSubscriptionJson & { endpoint: string } {
  const subscriptionJson = subscription.toJSON() as BrowserPushSubscriptionJson;
  const endpoint = subscriptionJson.endpoint || subscription.endpoint;
  const keys = subscriptionJson.keys ?? {};
  if (!endpoint || !keys.p256dh || !keys.auth) {
    throw new Error("Browser push subscription is missing endpoint or encryption keys.");
  }
  return {
    endpoint,
    expirationTime: subscriptionJson.expirationTime ?? null,
    keys,
  };
}

function shouldKeepBrowserSubscriptionAlive(
  state: BrowserNotificationState,
  previouslyVerified: boolean,
): boolean {
  const browserPush = state.browser_push;
  return shouldAttemptBrowserSubscriptionKeepAlive({
    disabled: browserPush.disabled_by_user || browserPush.registration_status === "disabled",
    platformSupported: browserPushPlatformSupported(browserPush),
    hasSubscriptionId: Boolean(browserPush.subscription_id),
    permissionGranted: browserPush.permission === "granted",
    previouslyVerified,
    ready: state.status === "ready",
    available: browserPush.available,
    registered: browserPush.registration_status === "registered",
  });
}

function waitForWorkerInstallation(worker: ServiceWorker): Promise<void> {
  if (worker.state === "installed" || worker.state === "activated" || worker.state === "redundant") {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let timeoutId: number | null = null;
    const cleanup = () => {
      worker.removeEventListener("statechange", handleStateChange);
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
    const handleStateChange = () => {
      if (worker.state === "installed" || worker.state === "activated" || worker.state === "redundant") {
        cleanup();
        resolve();
      }
    };
    timeoutId = window.setTimeout(() => {
      cleanup();
      resolve();
    }, SERVICE_WORKER_UPDATE_TIMEOUT_MS);
    worker.addEventListener("statechange", handleStateChange);
    handleStateChange();
  });
}

async function waitForServiceWorkerUpdate(registration: ServiceWorkerRegistration): Promise<void> {
  const nextWorker = registration.installing;
  if (nextWorker) {
    await waitForWorkerInstallation(nextWorker);
  }
}

async function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register(SERVICE_WORKER_PATH, {
    updateViaCache: "none",
  });

  try {
    await registration.update();
    await waitForServiceWorkerUpdate(registration);
  } catch (error) {
    console.warn(
      "[suncoast-shell] service worker update check failed",
      error instanceof Error ? error.message : error,
    );
  }

  return navigator.serviceWorker.ready;
}

async function getBrowserPushSubscriptionWithRetry(
  registration: ServiceWorkerRegistration,
): Promise<PushSubscription | null> {
  for (const delayMs of BROWSER_SUBSCRIPTION_LOOKUP_RETRY_DELAYS_MS) {
    if (delayMs > 0) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, delayMs));
    }
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) return subscription;
  }
  return null;
}

async function removeBrowserPushSubscription(
  registration: ServiceWorkerRegistration,
  subscription: PushSubscription,
): Promise<void> {
  await subscription.unsubscribe().catch(() => false);
  const remaining = await registration.pushManager.getSubscription();
  if (remaining?.endpoint === subscription.endpoint) {
    throw new Error("The browser retained an invalid push subscription after renewal was requested.");
  }
}

function BrowserNotificationIcon({ state }: { state: BrowserNotificationState["status"] }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="shell-browser-notifications__icon"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
    >
      <path
        d="M8.1 19a4 4 0 0 0 7.8 0"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M18.2 15.8V11a6.2 6.2 0 0 0-12.4 0v4.8l-1.2 1.6h14.8l-1.2-1.6Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {state === "ready" ? (
        <path
          d="m9.5 11.8 1.7 1.7 3.5-4"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
    </svg>
  );
}

export default function ShellBrowserNotifications({
  config,
  position,
  standalone = false,
  showTechnicalDetails = false,
  siteTag = "",
  languageTag,
  uiText: uiTextOverrides,
}: {
  config: AuthRuntimeConfig;
  position: string | null | undefined;
  standalone?: boolean;
  showTechnicalDetails?: boolean;
  siteTag?: "internal" | "external" | "";
  languageTag?: string | null;
  uiText?: ShellUiTextOverrides | null;
}) {
  const resolvedPosition = normalizePosition(position);
  const [authState, setAuthState] = useState<AuthState>(initialAuthState);
  const [state, setState] = useState<BrowserNotificationState>(initialBrowserNotificationState);
  const [notificationLinkSettings, setNotificationLinkSettings] = useState<NotificationLinkSettings>(
    initialNotificationLinkSettings,
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [serviceWorkerPreparationStatus, setServiceWorkerPreparationStatus] = useState<
    "preparing" | "ready" | "retrying"
  >("preparing");
  const [actionBusy, setActionBusy] = useState<"enable" | "disable" | "save" | null>(null);
  const [lastError, setLastError] = useState("");
  const [lastSuccess, setLastSuccess] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const authStateRef = useRef(authState);
  const stateRef = useRef(state);
  const notificationLinkSettingsRef = useRef(notificationLinkSettings);
  const listenersRef = useRef(new Set<(state: BrowserNotificationState) => void>());
  const publicKeyPromiseRef = useRef<Promise<string> | null>(null);
  const registrationPromiseRef = useRef<{ promise: Promise<BrowserNotificationState>; requestPermission: boolean } | null>(null);
  const keepAliveInFlightRef = useRef(false);
  const keepAliveEstablishedRef = useRef(false);
  const keepAliveFailureCountRef = useRef(0);
  const keepAliveRetryAtRef = useRef(0);
  const refreshRecoveryAttemptedRef = useRef(false);
  authStateRef.current = authState;
  const uiText = useMemo(
    () => getShellUiText(languageTag, uiTextOverrides),
    [languageTag, uiTextOverrides],
  );

  const publishState = useCallback((nextState: BrowserNotificationState) => {
    if (
      nextState.status === "ready"
      && nextState.browser_push.available
      && nextState.browser_push.registration_status === "registered"
      && Boolean(nextState.browser_push.subscription_id)
    ) {
      keepAliveEstablishedRef.current = true;
      keepAliveFailureCountRef.current = 0;
      keepAliveRetryAtRef.current = 0;
    }
    stateRef.current = nextState;
    setState(nextState);
    writeStorageValue(STATE_STORAGE_KEY, JSON.stringify(nextState));
    for (const listener of listenersRef.current) {
      listener(nextState);
    }
  }, []);

  const publishNotificationLinkSettings = useCallback((nextSettings: NotificationLinkSettings) => {
    notificationLinkSettingsRef.current = nextSettings;
    setNotificationLinkSettings(nextSettings);
    writeNotificationLinkSettings(nextSettings);
  }, []);

  const clearMissingBrowserSubscription = useCallback((
    browserPush: BrowserPushState,
    user: NotificationUserHint,
  ): BrowserNotificationState => {
    removeStorageValue(SUBSCRIPTION_ID_STORAGE_KEY);
    const browserInstallationId = browserPush.browser_installation_id || getOrCreateInstallationId();
    const savedLinkSettings = readNotificationLinkSettings(
      user,
      browserInstallationId,
      authState.isAuthenticated,
    );
    publishNotificationLinkSettings({
      ...savedLinkSettings,
      updated_at: new Date().toISOString(),
    });
    keepAliveEstablishedRef.current = false;
    keepAliveFailureCountRef.current = 0;
    keepAliveRetryAtRef.current = 0;
    const nextState = createState(withFallbackState({
      ...browserPush,
      available: false,
      reason: "browser_subscription_not_found",
      subscription_id: null,
      registration_status: "not_attempted",
      registration_error: null,
      disabled_by_user: false,
    }), authState);
    publishState(nextState);
    return nextState;
  }, [authState, publishNotificationLinkSettings, publishState]);

  const hydrateNotificationLinkSettings = useCallback(async (
    browserPush: BrowserPushState,
    user: NotificationUserHint,
    allowWebSocket = true,
  ): Promise<BrowserPushState | null> => {
    if (!browserPush.subscription_id || !browserPush.browser_installation_id) {
      return null;
    }
    let response: unknown;
    let webSocketAttempted = false;
    if (allowWebSocket && getSharedShellGraphqlTransport()) {
      webSocketAttempted = true;
      try {
        response = await requestBrowserSubscriptionActionOverSharedWebSocket<unknown>({
          document: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION,
          operationName: BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME,
          body: {
            browser_subscription_id: browserPush.subscription_id,
            browser_installation_id: browserPush.browser_installation_id,
          },
        });
      } catch (error) {
        console.warn(
          "[suncoast-shell] browser subscription WebSocket resolve failed; using same-origin fallback",
          error instanceof Error ? error.message : error,
        );
      }
    }
    if (response === undefined) {
      response = await requestJson<unknown>(
        browserSubscriptionDetailsEndpoint(browserPush.subscription_id, browserPush.browser_installation_id),
        { cache: "no-store" },
      );
      if (webSocketAttempted) refreshSharedShellGraphqlConnectionContext();
    }
    const envelope = asRecord(response) ?? {};
    const body = asRecord(envelope.body) ?? envelope;
    const notificationLink = asRecord(body.notification_link);
    const backendStatus = asString(body.status);
    if (
      asString(body.browser_subscription_id) !== browserPush.subscription_id ||
      asString(body.browser_installation_id) !== browserPush.browser_installation_id
    ) {
      return null;
    }
    if (backendStatusRequiresBrowserSubscriptionRenewal(backendStatus)) {
      throw new BrowserSubscriptionRenewalRequiredError(backendStatus);
    }
    if (
      backendStatus !== "active" ||
      asString(body.permission) !== "granted" ||
      !notificationLink
    ) return null;
    publishNotificationLinkSettings(normalizeNotificationLinkSettings(
      notificationLink,
      user,
      browserPush.browser_installation_id,
      authState.isAuthenticated,
    ));
    return {
      ...browserPush,
      ...emailValidationStateFromResponse(body, browserPush),
      routine_notifications_enabled: routineNotificationsEnabledFromResponse(
        body,
        browserPush.routine_notifications_enabled,
      ),
    };
  }, [authState.isAuthenticated, publishNotificationLinkSettings]);

  const loadPublicKey = useCallback(async (): Promise<string> => {
    if (!publicKeyPromiseRef.current) {
      publicKeyPromiseRef.current = requestJson<unknown>(BROWSER_PUSH_PUBLIC_KEY_ENDPOINT)
        .then((response) => {
          const envelope = asRecord(response) ?? {};
          const body = asRecord(envelope.body) ?? envelope;
          return asString(body.public_key, asString(body.publicKey, asString(body.vapid_public_key, asString(body.vapidPublicKey))));
        })
        .catch((error) => {
          publicKeyPromiseRef.current = null;
          throw error;
        });
    }
    return publicKeyPromiseRef.current;
  }, []);

  const reportBrowserCapability = useCallback(async (
    browserPush: BrowserPushState,
    user: NotificationUserHint,
  ): Promise<void> => {
    const linkSettings = readNotificationLinkSettings(
      user,
      browserPush.browser_installation_id,
      authState.isAuthenticated,
    );
    await postJson<unknown>(
      BROWSER_SUBSCRIPTION_ENDPOINT,
      buildBrowserCapabilityPayload(
        browserPush,
        user,
        !authState.accessToken,
        linkSettings,
      ),
    );
  }, [authState.accessToken, authState.isAuthenticated]);

  const reportBrowserCapabilityQuietly = useCallback((browserPush: BrowserPushState): void => {
    const reportableBrowserPush = withFallbackState(browserPush);
    void reportBrowserCapability(reportableBrowserPush, readUserHint(authState)).catch((error) => {
      console.warn(
        "[suncoast-shell] browser notification capability report failed",
        error instanceof Error ? error.message : error,
      );
    });
  }, [authState, reportBrowserCapability]);

  const upsertSubscription = useCallback(async (
    browserPush: BrowserPushState,
    user: NotificationUserHint,
    subscription: PushSubscription,
  ): Promise<{ subscriptionId: string; emailValidation: ReturnType<typeof emailValidationStateFromResponse> }> => {
    const subscriptionJson = subscription.toJSON() as BrowserPushSubscriptionJson;
    const endpoint = subscriptionJson.endpoint || subscription.endpoint;
    const keys = subscriptionJson.keys ?? {};
    if (!endpoint || !keys.p256dh || !keys.auth) {
      throw new Error("Browser push subscription is missing endpoint or encryption keys.");
    }

    const registeredBrowserPush = withFallbackState({
      ...browserPush,
      available: true,
      reason: "browser_push_registered",
      registration_status: "registered",
      registration_error: null,
    });
    const linkSettings = readNotificationLinkSettings(
      user,
      registeredBrowserPush.browser_installation_id,
      authState.isAuthenticated,
    );
    const payload = buildBrowserCapabilityPayload(
      registeredBrowserPush,
      user,
      !authState.accessToken,
      linkSettings,
      {
        endpoint,
        expirationTime: subscriptionJson.expirationTime ?? null,
        keys,
      },
    );
    let response: unknown;
    let webSocketAttempted = false;
    if (
      registeredBrowserPush.subscription_id
      && getSharedShellGraphqlTransport()
    ) {
      webSocketAttempted = true;
      try {
        response = await requestBrowserSubscriptionActionOverSharedWebSocket<unknown>({
          document: BROWSER_SUBSCRIPTION_UPSERT_OPERATION,
          operationName: BROWSER_SUBSCRIPTION_UPSERT_OPERATION_NAME,
          body: payload,
        });
      } catch (error) {
        console.warn(
          "[suncoast-shell] browser subscription WebSocket upsert failed; using same-origin fallback",
          error instanceof Error ? error.message : error,
        );
      }
    }
    if (response === undefined) {
      response = await postJson<unknown>(BROWSER_SUBSCRIPTION_ENDPOINT, payload);
      if (webSocketAttempted || registeredBrowserPush.subscription_id === null) {
        refreshSharedShellGraphqlConnectionContext();
      }
    }
    const envelope = asRecord(response) ?? {};
    const body = asRecord(envelope.body) ?? envelope;
    if (body.ok === false) {
      throw new Error(asString(body.error) || "Notification service rejected the browser subscription.");
    }
    const subscriptionId = asString(body.browser_subscription_id);
    if (!subscriptionId) {
      throw new Error("Notification service did not return a browser subscription id.");
    }
    const expectedLink = notificationLinkMetadata(
      linkSettings,
      user,
      registeredBrowserPush.browser_installation_id,
      authState.isAuthenticated,
    );
    const persistedLink = asRecord(body.notification_link);
    if (
      body.notification_link_persisted !== true ||
      !persistedLink ||
      persistedLink.persistent !== expectedLink.persistent ||
      asString(persistedLink.display_name) !== asString(expectedLink.display_name)
    ) {
      throw new Error("The notification service did not confirm that the persistent browser link settings were saved.");
    }
    writeStorageValue(SUBSCRIPTION_ID_STORAGE_KEY, subscriptionId);
    return {
      subscriptionId,
      emailValidation: emailValidationStateFromResponse(body, registeredBrowserPush),
    };
  }, [authState.accessToken, authState.isAuthenticated]);

  const runRegistration = useCallback(async (requestPermission: boolean): Promise<BrowserNotificationState> => {
    const baseBrowserPush = createBaseBrowserPushState();
    let forceBrowserSubscriptionRenewal = false;
    let nextBrowserPush: BrowserPushState = {
      ...baseBrowserPush,
      supported: browserPushPlatformSupported(baseBrowserPush),
    };

    if (nextBrowserPush.disabled_by_user && !requestPermission) {
      const nextState = createState(nextBrowserPush, authState);
      publishState(nextState);
      return nextState;
    }

    if (requestPermission && nextBrowserPush.disabled_by_user) {
      removeStorageValue(DISABLED_BY_USER_STORAGE_KEY);
      nextBrowserPush = {
        ...nextBrowserPush,
        reason: "not_checked",
        registration_status: "not_attempted",
        disabled_by_user: false,
      };
    }

    if (!nextBrowserPush.supported) {
      nextBrowserPush = {
        ...nextBrowserPush,
        reason: "browser_push_unsupported",
        registration_status: "failed",
      };
      reportBrowserCapabilityQuietly(nextBrowserPush);
      const nextState = createState(nextBrowserPush, authState);
      publishState(nextState);
      return nextState;
    }

    if (!requestPermission && nextBrowserPush.subscription_id) {
      const user = readUserHint(authState);
      try {
        const resolved = await hydrateNotificationLinkSettings(nextBrowserPush, user);
        if (!resolved) {
          nextBrowserPush = clearMissingBrowserSubscription(nextBrowserPush, user).browser_push;
        } else {
          nextBrowserPush = withFallbackState({
            ...resolved,
            available: false,
            reason: "browser_subscription_verifying",
            registration_status: "registered",
            registration_error: null,
          });
        }
      } catch (error) {
        if (isMissingBrowserSubscriptionError(error)) {
          nextBrowserPush = clearMissingBrowserSubscription(nextBrowserPush, user).browser_push;
        } else if (error instanceof BrowserSubscriptionRenewalRequiredError) {
          forceBrowserSubscriptionRenewal = true;
          nextBrowserPush = withFallbackState({
            ...nextBrowserPush,
            available: false,
            reason: "browser_subscription_renewal_required",
            registration_status: "registered",
            registration_error: null,
          });
        } else {
          const failedState = createState(withFallbackState({
            ...nextBrowserPush,
            available: false,
            reason: "browser_subscription_verification_failed",
            registration_status: "failed",
            registration_error: error instanceof Error
              ? error.message
              : "Unable to verify the saved browser push subscription.",
          }), authState);
          publishState(failedState);
          return failedState;
        }
      }
    }

    let permission = Notification.permission;
    if (permission === "default" && requestPermission) {
      try {
        permission = await Notification.requestPermission();
      } catch (error) {
        nextBrowserPush = {
          ...nextBrowserPush,
          permission: Notification.permission,
          reason: "permission_request_failed",
          registration_status: "failed",
          registration_error: error instanceof Error
            ? `Unable to request notification permission: ${error.message}`
            : "Unable to request notification permission.",
        };
        const nextState = createState(nextBrowserPush, authState);
        publishState(nextState);
        return nextState;
      }
    }
    nextBrowserPush = {
      ...nextBrowserPush,
      permission,
      reason: permission === "default" ? "permission_default" : `permission_${permission}`,
    };

    let registration: ServiceWorkerRegistration | null = null;
    try {
      registration = await registerServiceWorker();
      nextBrowserPush = {
        ...nextBrowserPush,
        service_worker_ready: true,
      };
    } catch (error) {
      nextBrowserPush = {
        ...nextBrowserPush,
        reason: "service_worker_registration_failed",
        registration_status: "failed",
        registration_error: error instanceof Error ? error.message : "Service worker registration failed.",
      };
      reportBrowserCapabilityQuietly(nextBrowserPush);
      const nextState = createState(nextBrowserPush, authState);
      publishState(nextState);
      return nextState;
    }

    if (permission !== "granted") {
      reportBrowserCapabilityQuietly(nextBrowserPush);
      const nextState = createState(nextBrowserPush, authState);
      publishState(nextState);
      return nextState;
    }

    const user = readUserHint(authState);
    const linkSettings = readNotificationLinkSettings(
      user,
      nextBrowserPush.browser_installation_id,
      authState.isAuthenticated,
    );
    const linkMetadata = notificationLinkMetadata(
      linkSettings,
      user,
      nextBrowserPush.browser_installation_id,
      authState.isAuthenticated,
    );
    if (!browserSubscriptionEmailFromLink(user, linkMetadata)) {
      const waitingForEmailState = createState(withFallbackState({
        ...nextBrowserPush,
        available: false,
        reason: "notification_email_required",
        registration_status: "not_attempted",
        registration_error: null,
      }), authState);
      publishState(waitingForEmailState);
      return waitingForEmailState;
    }

    try {
      let subscription = await getBrowserPushSubscriptionWithRetry(registration);
      if (forceBrowserSubscriptionRenewal && subscription) {
        await removeBrowserPushSubscription(registration, subscription);
        subscription = null;
      }
      const recoveryAction = browserSubscriptionRecoveryAction({
        disabled: nextBrowserPush.disabled_by_user,
        platformSupported: browserPushPlatformSupported(nextBrowserPush),
        permissionGranted: permission === "granted",
        hasBrowserSubscription: Boolean(subscription),
      });
      let subscriptionRenewed = recoveryAction === "renew";
      if (recoveryAction === "renew") {
        const publicKey = await loadPublicKey();
        if (!publicKey) {
          throw new Error("Browser push VAPID public key is not configured.");
        }
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToArrayBuffer(publicKey),
        });
      }
      if (!subscription) {
        throw new Error("Browser push subscription recovery did not produce an active subscription.");
      }
      await hydrateNotificationLinkSettings(nextBrowserPush, user).catch((error) => {
        console.warn(
          "[suncoast-shell] browser notification link hydration failed",
          error instanceof Error ? error.message : error,
        );
      });
      let subscriptionResult: Awaited<ReturnType<typeof upsertSubscription>>;
      try {
        subscriptionResult = await upsertSubscription(nextBrowserPush, user, subscription);
      } catch (error) {
        if (!shouldReplaceBrowserSubscriptionAfterRegistrationFailure({
          message: error instanceof Error ? error.message : String(error),
          status: error instanceof BrowserNotificationRequestError ? error.status : undefined,
          code: error instanceof BrowserNotificationRequestError ? error.code : undefined,
          explicit: requestPermission,
        })) {
          throw error;
        }

        await removeBrowserPushSubscription(registration, subscription);
        removeStorageValue(SUBSCRIPTION_ID_STORAGE_KEY);
        nextBrowserPush = {
          ...nextBrowserPush,
          subscription_id: null,
          available: false,
          registration_status: "not_attempted",
        };
        const publicKey = await loadPublicKey();
        if (!publicKey) {
          throw new Error("Browser push VAPID public key is not configured.");
        }
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToArrayBuffer(publicKey),
        });
        subscriptionRenewed = true;
        subscriptionResult = await upsertSubscription(nextBrowserPush, user, subscription);
      }
      nextBrowserPush = {
        ...nextBrowserPush,
        available: true,
        reason: subscriptionRenewed
          ? "browser_subscription_renewed"
          : "browser_subscription_restored",
        subscription_id: subscriptionResult.subscriptionId,
        ...subscriptionResult.emailValidation,
        registration_status: "registered",
        registration_error: null,
        disabled_by_user: false,
      };
    } catch (error) {
      nextBrowserPush = {
        ...nextBrowserPush,
        available: false,
        reason: "subscription_registration_failed",
        registration_status: "failed",
        registration_error: error instanceof Error ? error.message : "Unable to register browser push subscription.",
      };
      reportBrowserCapabilityQuietly(nextBrowserPush);
    }

    const nextState = createState(nextBrowserPush, authState);
    publishState(nextState);
    return nextState;
  }, [authState, clearMissingBrowserSubscription, hydrateNotificationLinkSettings, loadPublicKey, publishState, reportBrowserCapabilityQuietly, upsertSubscription]);

  const ensureRegistered = useCallback(async (
    requestPermission: boolean,
    forceNewRegistration = false,
  ): Promise<BrowserNotificationState> => {
    while (registrationPromiseRef.current) {
      const inFlight = registrationPromiseRef.current;
      if (!forceNewRegistration && (!requestPermission || inFlight.requestPermission)) {
        return inFlight.promise;
      }
      await inFlight.promise.catch(() => undefined);
    }

    const promise = runRegistration(requestPermission);
    registrationPromiseRef.current = { promise, requestPermission };
    try {
      return await promise;
    } finally {
      if (registrationPromiseRef.current?.promise === promise) {
        registrationPromiseRef.current = null;
      }
    }
  }, [runRegistration]);

  const runKeepAlive = useCallback(async (): Promise<{ ok: boolean; retryDelayMs?: number }> => {
    const currentState = stateRef.current;
    if (!shouldKeepBrowserSubscriptionAlive(
      currentState,
      keepAliveEstablishedRef.current || refreshRecoveryAttemptedRef.current,
    )) {
      return { ok: true };
    }
    if (keepAliveInFlightRef.current) {
      return { ok: true };
    }

    keepAliveInFlightRef.current = true;
    try {
      let registration: ServiceWorkerRegistration;
      try {
        registration = await navigator.serviceWorker.ready;
      } catch {
        const recovered = await ensureRegistered(false);
        if (recovered.status === "ready") {
          keepAliveFailureCountRef.current = 0;
          keepAliveRetryAtRef.current = 0;
          return { ok: true };
        }
        throw new Error(recovered.browser_push.registration_error || "Browser service worker is not ready.");
      }

      const subscription = await getBrowserPushSubscriptionWithRetry(registration);
      if (!subscription) {
        const recovered = await ensureRegistered(false);
        if (recovered.status === "ready") {
          keepAliveFailureCountRef.current = 0;
          keepAliveRetryAtRef.current = 0;
          return { ok: true };
        }
        throw new Error(recovered.browser_push.registration_error || "Browser push subscription was not found.");
      }

      const user = readUserHint(authState);
      const currentBrowserPush = stateRef.current.browser_push;
      const verifyForHttpFallback = async (): Promise<BrowserNotificationState | null> => {
        try {
          const resolved = await hydrateNotificationLinkSettings(currentBrowserPush, user, false);
          if (resolved) return null;
          clearMissingBrowserSubscription(currentBrowserPush, user);
          const recovered = await ensureRegistered(false, true);
          if (recovered.status === "ready") return recovered;
          throw new Error(recovered.browser_push.registration_error || "Browser subscription could not be recreated.");
        } catch (error) {
          if (error instanceof BrowserSubscriptionRenewalRequiredError) {
            const recovered = await ensureRegistered(false, true);
            if (recovered.status === "ready") return recovered;
            throw new Error(recovered.browser_push.registration_error || "Browser subscription could not be renewed.");
          }
          if (isMissingBrowserSubscriptionError(error)) {
            clearMissingBrowserSubscription(currentBrowserPush, user);
            const recovered = await ensureRegistered(false, true);
            if (recovered.status === "ready") return recovered;
            throw new Error(recovered.browser_push.registration_error || "Browser subscription could not be recreated.");
          }
          throw error;
        }
      };
      const sharedWebSocketAvailable = Boolean(getSharedShellGraphqlTransport());
      let httpFallbackVerified = false;
      if (!sharedWebSocketAvailable) {
        const recovered = await verifyForHttpFallback();
        if (recovered) return { ok: true };
        httpFallbackVerified = true;
      }
      const heartbeatBrowserPush = withFallbackState({
        ...currentBrowserPush,
        available: true,
        reason: "browser_subscription_keep_alive",
        permission: "Notification" in window ? Notification.permission : currentBrowserPush.permission,
        service_worker_ready: true,
        registration_status: "registered",
        registration_error: null,
        disabled_by_user: false,
      });
      const linkSettings = readNotificationLinkSettings(
        user,
        heartbeatBrowserPush.browser_installation_id,
        authState.isAuthenticated,
      );
      const linkMetadata = notificationLinkMetadata(
        linkSettings,
        user,
        heartbeatBrowserPush.browser_installation_id,
        authState.isAuthenticated,
      );
      if (!browserSubscriptionEmailFromLink(user, linkMetadata)) {
        return { ok: true };
      }
      const heartbeatPayload = buildBrowserCapabilityPayload(
        heartbeatBrowserPush,
        user,
        !authState.accessToken,
        linkSettings,
        pushSubscriptionPayload(subscription),
      );
      let response: unknown;
      let webSocketAttempted = false;
      if (sharedWebSocketAvailable) {
        webSocketAttempted = true;
        try {
          response = await requestBrowserSubscriptionActionOverSharedWebSocket<unknown>({
            document: BROWSER_SUBSCRIPTION_RECONCILE_OPERATION,
            operationName: BROWSER_SUBSCRIPTION_RECONCILE_OPERATION_NAME,
            body: heartbeatPayload,
          });
        } catch (error) {
          console.warn(
            "[suncoast-shell] browser subscription WebSocket keep-alive failed; using same-origin fallback",
            error instanceof Error ? error.message : error,
          );
        }
      }
      if (response === undefined) {
        if (!httpFallbackVerified) {
          const recovered = await verifyForHttpFallback();
          if (recovered) return { ok: true };
        }
        response = await postJson<unknown>(BROWSER_SUBSCRIPTION_ENDPOINT, heartbeatPayload);
        if (webSocketAttempted) refreshSharedShellGraphqlConnectionContext();
      }
      const envelope = asRecord(response) ?? {};
      const body = asRecord(envelope.body) ?? envelope;
      if (body.ok === false) {
        throw new Error(asString(body.error) || "Notification service rejected the browser keep-alive.");
      }
      if (body.recreation_required === true) {
        clearMissingBrowserSubscription(currentBrowserPush, user);
        const recovered = await ensureRegistered(false, true);
        if (recovered.status === "ready") return { ok: true };
        throw new Error(recovered.browser_push.registration_error || "Browser subscription could not be recreated.");
      }
      if (
        body.renewal_required === true
        || backendStatusRequiresBrowserSubscriptionRenewal(asString(body.status))
      ) {
        const recovered = await ensureRegistered(false, true);
        if (recovered.status === "ready") return { ok: true };
        throw new Error(recovered.browser_push.registration_error || "Browser subscription could not be renewed.");
      }

      const subscriptionId =
        asString(body.browser_subscription_id) ||
        heartbeatBrowserPush.subscription_id ||
        readStorageValue(SUBSCRIPTION_ID_STORAGE_KEY) ||
        null;
      if (subscriptionId) {
        writeStorageValue(SUBSCRIPTION_ID_STORAGE_KEY, subscriptionId);
      }
      publishState(createState({
        ...heartbeatBrowserPush,
        subscription_id: subscriptionId,
        ...emailValidationStateFromResponse(body, heartbeatBrowserPush),
        routine_notifications_enabled: routineNotificationsEnabledFromResponse(
          body,
          heartbeatBrowserPush.routine_notifications_enabled,
        ),
      }, authState));
      keepAliveFailureCountRef.current = 0;
      keepAliveRetryAtRef.current = 0;
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Browser subscription keep-alive failed.";
      const failedBrowserPush = withFallbackState({
        ...stateRef.current.browser_push,
        available: false,
        reason: "browser_subscription_keep_alive_failed",
        registration_status: "failed",
        registration_error: message,
        disabled_by_user: false,
      });
      publishState(createState(failedBrowserPush, authState));
      keepAliveFailureCountRef.current += 1;
      const retryAfterMs = error instanceof BrowserNotificationRequestError
        ? error.retryAfterMs
        : undefined;
      const retryDelayMs = browserSubscriptionRetryDelayMs(
        keepAliveFailureCountRef.current,
        retryAfterMs,
      );
      keepAliveRetryAtRef.current = Date.now() + retryDelayMs;
      console.warn("[suncoast-shell] browser subscription keep-alive failed", {
        message,
        status: error instanceof BrowserNotificationRequestError ? error.status : undefined,
        retryDelayMs,
        consecutiveFailures: keepAliveFailureCountRef.current,
      });
      return { ok: false, retryDelayMs };
    } finally {
      keepAliveInFlightRef.current = false;
    }
  }, [authState, clearMissingBrowserSubscription, ensureRegistered, hydrateNotificationLinkSettings, publishState]);

  const setRoutineNotificationsEnabled = useCallback(async (enabled: boolean): Promise<BrowserNotificationState> => {
    const currentBrowserPush = stateRef.current.browser_push;
    const subscriptionId = currentBrowserPush.subscription_id || readStorageValue(SUBSCRIPTION_ID_STORAGE_KEY);
    const browserInstallationId = currentBrowserPush.browser_installation_id || getOrCreateInstallationId();
    if (!subscriptionId) {
      throw new Error("Browser subscription identity is unavailable.");
    }
    const response = await patchJson<unknown>(browserSubscriptionPreferenceEndpoint(subscriptionId), {
      browser_installation_id: browserInstallationId,
      routine_notifications_enabled: enabled,
    });
    const envelope = asRecord(response) ?? {};
    const body = asRecord(envelope.body) ?? envelope;
    if (body.ok === false) {
      throw new Error(asString(body.error) || "Unable to update communication preferences.");
    }
    removeStorageValue(DISABLED_BY_USER_STORAGE_KEY);
    const updatedBrowserPush = withFallbackState({
      ...currentBrowserPush,
      browser_installation_id: browserInstallationId,
      available: true,
      reason: enabled ? "browser_push_registered" : "routine_notifications_disabled",
      subscription_id: subscriptionId,
      registration_status: "registered",
      registration_error: null,
      disabled_by_user: false,
      routine_notifications_enabled: enabled,
    });
    const nextState = createState(updatedBrowserPush, authState);
    publishState(nextState);
    return nextState;
  }, [authState, publishState]);

  const enrollNotificationEmail = useCallback(async (input: {
    email: string;
    tags?: string[];
  }): Promise<BrowserNotificationState> => {
    const email = input.email.trim().toLowerCase();
    if (!isValidBrowserNotificationEmail(email)) {
      throw new Error("Enter a valid email address before subscribing.");
    }
    publishNotificationLinkSettings(normalizeNotificationLinkSettings({
      ...notificationLinkSettingsRef.current,
      persistent: true,
      display_name: email,
      updated_at: new Date().toISOString(),
    }, readUserHint(authState), getOrCreateInstallationId(), authState.isAuthenticated));
    let nextState = await ensureRegistered(true, true);
    if (nextState.status !== "ready") {
      if (nextState.browser_push.registration_error) {
        throw new Error(nextState.browser_push.registration_error);
      }
      if (nextState.browser_push.permission === "default") {
        throw new Error("Notification permission was not granted. Choose Allow in the browser prompt and try again.");
      }
      if (nextState.browser_push.permission === "denied") {
        throw new Error("Notification permission is blocked for this site. Allow notifications in the browser settings and try again.");
      }
      throw new Error(uiText.notificationsErrorText);
    }
    if (
      nextState.browser_push.subscription_id
      && !nextState.browser_push.routine_notifications_enabled
      && nextState.browser_push.email_validation_status === "validated"
    ) {
      nextState = await setRoutineNotificationsEnabled(true);
    }
    return nextState;
  }, [authState, ensureRegistered, publishNotificationLinkSettings, setRoutineNotificationsEnabled, uiText.notificationsErrorText]);

  const onSaveNotificationLink = useCallback(() => {
    const email = notificationLinkSettingsRef.current.display_name.trim().toLowerCase();
    if (!isValidBrowserNotificationEmail(email)) {
      setLastSuccess("");
      setLastError("Enter a valid email address before subscribing.");
      return;
    }
    setActionBusy("save");
    setLastError("");
    setLastSuccess("");
    void enrollNotificationEmail({ email })
      .then((nextState) => {
        if (nextState.browser_push.email_validation_status === "pending") {
          setLastSuccess("Browser notifications are active. Check your email to confirm email notifications.");
          setMenuOpen(true);
        } else if (nextState.browser_push.email_validation_status === "failed" || nextState.browser_push.email_validation_status === "expired") {
          setLastError("Browser notifications are active, but email validation did not complete. Update the email address and try again.");
          setMenuOpen(true);
        } else {
          setLastSuccess("Subscribed for notifications.");
          setMenuOpen(false);
        }
      })
      .catch((error) => {
        setLastError(error instanceof Error ? error.message : "Unable to save notification settings.");
      })
      .finally(() => setActionBusy(null));
  }, [enrollNotificationEmail]);

  const onDisableNotifications = useCallback(() => {
    setActionBusy("disable");
    setLastError("");
    void setRoutineNotificationsEnabled(false)
      .then(() => {
      setLastSuccess("Routine communications are off. This browser remains available for high-priority and urgent notifications.");
      })
      .catch((error) => {
        setLastError(error instanceof Error ? error.message : "Unable to update communication preferences.");
      })
      .finally(() => setActionBusy(null));
  }, [setRoutineNotificationsEnabled]);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }

    let cancelled = false;
    let retryTimer: number | null = null;
    let consecutiveFailures = 0;

    const prepareServiceWorker = async (): Promise<void> => {
      setServiceWorkerPreparationStatus((current) => current === "ready" ? current : "preparing");
      try {
        await registerServiceWorker();
        if (cancelled) return;

        consecutiveFailures = 0;
        setServiceWorkerPreparationStatus("ready");
        const currentState = stateRef.current;
        if (!currentState.browser_push.service_worker_ready) {
          publishState(createState({
            ...currentState.browser_push,
            service_worker_ready: true,
          }, authStateRef.current));
        }
      } catch (error) {
        if (cancelled) return;

        consecutiveFailures += 1;
        const retryDelayMs = Math.min(
          SERVICE_WORKER_PREPARATION_RETRY_MAX_MS,
          SERVICE_WORKER_PREPARATION_RETRY_MS * 2 ** Math.min(4, consecutiveFailures - 1),
        );
        setServiceWorkerPreparationStatus("retrying");
        console.warn(
          "[suncoast-shell] service worker is not ready for notification registration; retrying",
          error instanceof Error ? error.message : error,
        );
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          void prepareServiceWorker();
        }, retryDelayMs);
      }
    };

    void prepareServiceWorker();
    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [publishState]);

  useEffect(() => {
    const auth = ensureSuncoastAuth(config);
    setAuthState(auth.getState());
    const unsubscribe = auth.subscribe((nextAuthState) => {
      setAuthState(nextAuthState);
    });
    return () => {
      unsubscribe();
    };
  }, [
    config,
    config.enabled,
    config.clientId,
    config.scope,
    config.audience,
    config.gatewayUrl,
    config.gatewayAppSlug,
    config.gatewayCodeParam,
    config.gatewayStartPath,
    config.gatewayExchangePath,
    config.authorizationUrl,
    config.tokenUrl,
    config.userInfoUrl,
    config.logoutUrl,
    config.redirectUri,
    config.postLogoutRedirectUri,
  ]);

  useEffect(() => {
    let initializedBrowserPush = stateRef.current.browser_push;
    if (!stateRef.current.updated_at) {
      const browserPush = createBaseBrowserPushState();
      initializedBrowserPush = withFallbackState({
        ...browserPush,
        supported: browserPushPlatformSupported(browserPush),
      });
      publishState(createState(initializedBrowserPush, authState));
    }

    if (refreshRecoveryAttemptedRef.current) return;
    const authReady = !config.enabled || authState.status === "ready";
    if (!shouldAttemptBrowserSubscriptionStartupRecovery({
      authReady,
      disabled: initializedBrowserPush.disabled_by_user,
      platformSupported: browserPushPlatformSupported(initializedBrowserPush),
      permissionGranted: initializedBrowserPush.permission === "granted",
    })) {
      return;
    }
    refreshRecoveryAttemptedRef.current = true;
    void ensureRegistered(false);
  }, [authState, config.enabled, ensureRegistered, publishState]);

  useEffect(() => {
    const user = readUserHint(authState);
    const browserInstallationId = stateRef.current.browser_push.browser_installation_id || getOrCreateInstallationId();
    const nextSettings = normalizeNotificationLinkSettings(
      readNotificationLinkSettings(user, browserInstallationId, authState.isAuthenticated),
      user,
      browserInstallationId,
      authState.isAuthenticated,
    );
    publishNotificationLinkSettings(nextSettings);
  }, [
    authState,
    publishNotificationLinkSettings,
  ]);

  useEffect(() => {
    const api: BrowserNotificationApi = {
      getState: () => stateRef.current,
      getEnrollment: () => ({
        email: notificationLinkSettingsRef.current.display_name.trim().toLowerCase(),
        emailValidationId: stateRef.current.browser_push.email_validation_id,
        emailValidationStatus: stateRef.current.browser_push.email_validation_status,
        routineNotificationsEnabled: stateRef.current.browser_push.routine_notifications_enabled,
      }),
      getSupport: () => supportFromState(stateRef.current),
      getContext: (input) => contextFromState(stateRef.current, input),
      ensureRegistered: () => ensureRegistered(false),
      requestPermissionAndRegister: () => ensureRegistered(true),
      enroll: enrollNotificationEmail,
      setRoutineNotificationsEnabled,
      subscribe: (listener) => {
        listenersRef.current.add(listener);
        listener(stateRef.current);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
    };
    return installBrowserNotificationRuntime(api);
  }, [enrollNotificationEmail, ensureRegistered, setRoutineNotificationsEnabled]);

  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const clearScheduledTick = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };
    const scheduleTick = (delayMs: number) => {
      clearScheduledTick();
      timerId = window.setTimeout(() => {
        void runKeepAlive().then((result) => {
          if (cancelled) {
            return;
          }
          scheduleTick(result.ok
            ? BROWSER_SUBSCRIPTION_KEEP_ALIVE_INTERVAL_MS
            : result.retryDelayMs ?? browserSubscriptionRetryDelayMs(1));
        });
      }, delayMs);
    };
    const scheduleImmediateTick = () => {
      if (!cancelled) {
        scheduleTick(Math.max(0, keepAliveRetryAtRef.current - Date.now()));
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        scheduleImmediateTick();
      }
    };
    const handleServiceWorkerMessage = (event: MessageEvent) => {
      const payload = asRecord(event.data);
      if (payload?.type === BROWSER_SUBSCRIPTION_CHANGED_MESSAGE) {
        scheduleImmediateTick();
      }
    };

    scheduleTick(BROWSER_SUBSCRIPTION_KEEP_ALIVE_INITIAL_DELAY_MS);
    window.addEventListener("online", scheduleImmediateTick);
    window.addEventListener("focus", scheduleImmediateTick);
    window.addEventListener("pageshow", scheduleImmediateTick);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    navigator.serviceWorker?.addEventListener("message", handleServiceWorkerMessage);

    return () => {
      cancelled = true;
      clearScheduledTick();
      window.removeEventListener("online", scheduleImmediateTick);
      window.removeEventListener("focus", scheduleImmediateTick);
      window.removeEventListener("pageshow", scheduleImmediateTick);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      navigator.serviceWorker?.removeEventListener("message", handleServiceWorkerMessage);
    };
  }, [runKeepAlive]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current && !containerRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  const controlLabel = state.status === "ready"
    ? uiText.notificationsReadyLabel
    : uiText.notificationsEnableLabel;
  const statusText = useMemo(() => {
    if (!state.browser_push.service_worker_ready && browserPushPlatformSupported(state.browser_push)) {
      return serviceWorkerPreparationStatus === "retrying"
        ? "Notifications are waiting for the app to finish starting. This will retry automatically."
        : "Preparing notifications. Subscribe will become available when the app is ready.";
    }
    if (state.status === "ready" && !state.browser_push.routine_notifications_enabled) {
      return "Routine communications are off. High-priority and urgent browser notifications can still be delivered.";
    }
    switch (state.status) {
      case "ready":
        return uiText.notificationsReadyText;
      case "disabled":
        return "Notifications are turned off. Enter your email and press Subscribe to turn them on.";
      case "blocked":
        return "Notifications are blocked. Allow notifications for this site in your browser settings, then press Subscribe again.";
      case "unsupported":
        return "This browser cannot receive browser notifications here. Use a supported browser, or install and open this site as a web app on iPhone or iPad.";
      case "error":
        return `${state.browser_push.registration_error || uiText.notificationsErrorText} Correct the problem, then press Subscribe again.`;
      case "needs_permission":
        return "Enter your email, press Subscribe, and choose Allow when the browser asks for notification permission.";
      case "checking":
        return state.browser_push.permission === "granted"
          ? "Notification permission is granted, but registration is incomplete. Enter your email and press Subscribe to finish."
          : "Enter your email, press Subscribe, and choose Allow when the browser asks for notification permission.";
      case "auth_required":
        return "Sign in, then enter your email and press Subscribe to finish enabling notifications.";
      default:
        return "Enter your email and press Subscribe to enable notifications.";
    }
  }, [serviceWorkerPreparationStatus, state, uiText]);

  const canRequestPermission =
    (state.status !== "ready" || !state.browser_push.routine_notifications_enabled) &&
    state.status !== "unsupported";
  const busy = actionBusy !== null;
  const emailValidationPending = state.browser_push.email_validation_status === "pending";
  const emailValidationFailed = state.browser_push.email_validation_status === "failed"
    || state.browser_push.email_validation_status === "expired";
  const subscribeEnabled = shouldEnableBrowserNotificationSubscribe({
    serviceWorkerReady: state.browser_push.service_worker_ready,
    canRequestPermission,
    alreadyReady: state.status === "ready",
    busy,
    emailValidationPending,
  });
  const canDisableNotifications =
    state.status === "ready" &&
    state.browser_push.routine_notifications_enabled &&
    Boolean(state.browser_push.subscription_id);
  const isAuthenticatedLink = notificationLinkSettings.identity_type === "authenticated_user";
  const notificationLinkDisplayName = notificationLinkSettings.display_name || authenticatedLinkDisplayName(state.user);
  const hideUnsupportedWidget = !browserPushPlatformSupported(state.browser_push);
  const subscriptionGuidance = showTechnicalDetails
    ? siteTag === "internal"
      ? "Subscribe for notifications by entering your email and pressing Subscribe. Browser notifications can begin immediately. Email notifications remain disabled until you confirm the validation email, and these settings are locked while confirmation is pending. You can register the same email address in more than one browser. Notifications use the browser where you made the request when it is registered, unless you choose a favorite device in Preferences; if neither is available, another active registered browser is used."
      : "Subscribe for notifications by entering your email and pressing Subscribe. Browser notifications can begin immediately. Email notifications remain disabled until you confirm the validation email, and these settings are locked while confirmation is pending. You can register the same email address in more than one browser. Notifications use the browser where you made the request when it is registered; otherwise another active registered browser is used."
    : siteTag === "internal"
      ? "Enter your email to subscribe this device. Choose delivery devices in Preferences."
      : "Enter your email to subscribe this device.";

  const updateNotificationLinkSettings = (patch: Partial<NotificationLinkSettings>): void => {
    setLastSuccess("");
    const nextSettings = normalizeNotificationLinkSettings(
      {
        ...notificationLinkSettingsRef.current,
        ...patch,
        updated_at: new Date().toISOString(),
      },
      state.user,
      state.browser_push.browser_installation_id,
      authState.isAuthenticated,
    );
    publishNotificationLinkSettings(nextSettings);
  };

  if (hideUnsupportedWidget) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      className={standalone ? "shell-browser-notifications shell-browser-notifications--standalone" : "shell-browser-notifications"}
      data-position={resolvedPosition}
      data-status={state.status}
    >
      <button
        type="button"
        className="shell-browser-notifications__trigger"
        aria-label={controlLabel}
        aria-expanded={menuOpen}
        title={controlLabel}
        onClick={() => setMenuOpen((open) => !open)}
      >
        <BrowserNotificationIcon state={state.status} />
        <span className="shell-browser-notifications__status-dot" aria-hidden="true" />
      </button>
      {menuOpen ? (
        <div className="shell-browser-notifications__panel" role="dialog" aria-label={uiText.notificationsPanelLabel}>
          <p className="shell-browser-notifications__heading">{uiText.notificationsPanelHeading}</p>
          <p className="shell-browser-notifications__text">{statusText}</p>
          {showTechnicalDetails ? (
            <p className="shell-browser-notifications__meta">{uiText.notificationsPrivacyText}</p>
          ) : null}
          <div className="shell-browser-notifications__section">
            {!canDisableNotifications ? (
              <p className="shell-browser-notifications__text">{subscriptionGuidance}</p>
            ) : null}
            {notificationLinkSettings.persistent && isAuthenticatedLink ? (
              <p className="shell-browser-notifications__meta">
                {formatShellUiText(uiText.notificationsPersistentAccountText, { user: notificationLinkDisplayName })}
              </p>
            ) : null}
            {(
              <>
                <label className="shell-browser-notifications__field">
                  <span>Email address</span>
                  <input
                    type="email"
                    value={notificationLinkSettings.display_name}
                    placeholder="you@example.com"
                    maxLength={80}
                    disabled={emailValidationPending}
                    onChange={(event) => updateNotificationLinkSettings({ display_name: event.currentTarget.value })}
                  />
                </label>
                {showTechnicalDetails ? (
                  <>
                    <p className="shell-browser-notifications__meta">
                      Link type: {notificationLinkSettings.identity_type === "authenticated_user" ? "Authenticated user" : "Browser link"}
                    </p>
                    <p className="shell-browser-notifications__meta">
                      Link identity: {notificationLinkSettings.identity_key || "Not available"}
                    </p>
                    <p className="shell-browser-notifications__meta">
                      Subscription: {state.browser_push.subscription_id || "Not available"}
                    </p>
                    <p className="shell-browser-notifications__meta">
                      Browser permission: {state.browser_push.permission}
                    </p>
                    <p className="shell-browser-notifications__meta">
                      Registration status: {state.browser_push.registration_status}
                    </p>
                    <p className="shell-browser-notifications__meta">
                      Routine communications: {state.browser_push.routine_notifications_enabled ? "Enabled" : "Disabled"}
                    </p>
                    <p className="shell-browser-notifications__meta">
                      Email validation: {state.browser_push.email_validation_status || "Not requested"}
                    </p>
                    <p className="shell-browser-notifications__meta">
                      Last saved: {notificationLinkSettings.updated_at || "Not available"}
                    </p>
                  </>
                ) : null}
              </>
            )}
          </div>
          {lastError ? <p className="shell-browser-notifications__error">{lastError}</p> : null}
          {lastSuccess ? <p className="shell-browser-notifications__meta" role="status">{lastSuccess}</p> : null}
          {emailValidationPending ? (
            <p className="shell-browser-notifications__meta" role="status">
              {showTechnicalDetails
                ? `Confirmation was sent to ${notificationLinkDisplayName}. Browser notifications are active now. Email notifications remain disabled until confirmation finishes; notification settings cannot be changed while validation is pending.`
                : `Confirmation sent to ${notificationLinkDisplayName}. Browser notifications are active; email begins after confirmation.`}
            </p>
          ) : null}
          {emailValidationFailed ? (
            <>
              <p className="shell-browser-notifications__error" role="status">
                Email confirmation {state.browser_push.email_validation_status}. Browser notifications remain active.{" "}
                {canDisableNotifications
                  ? "Update the email address and retry confirmation."
                  : "Update the email address and press Subscribe to try again."}
              </p>
              {canDisableNotifications ? (
                <button
                  type="button"
                  className="shell-browser-notifications__button"
                  disabled={!subscribeEnabled}
                  onClick={onSaveNotificationLink}
                >
                  {actionBusy === "save" ? "Retrying confirmation..." : "Retry email confirmation"}
                </button>
              ) : null}
            </>
          ) : null}
          <div className="shell-browser-notifications__actions">
            <button
              type="button"
              className="shell-browser-notifications__button"
              onClick={() => {
                setMenuOpen(false);
                setLastError("");
              }}
            >
              {uiText.notificationsLaterAction}
            </button>
            {canDisableNotifications ? (
              <button
                type="button"
                className="shell-browser-notifications__button shell-browser-notifications__button--danger"
                disabled={busy}
                onClick={onDisableNotifications}
              >
                {actionBusy === "disable" ? "Updating..." : "Unsubscribe from routine"}
              </button>
            ) : (
              <button
                type="button"
                className="shell-browser-notifications__button shell-browser-notifications__button--primary"
                disabled={!subscribeEnabled}
                onClick={onSaveNotificationLink}
              >
                {actionBusy === "save"
                  ? "Subscribing..."
                  : state.browser_push.service_worker_ready
                    ? "Subscribe"
                    : "Preparing..."}
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
