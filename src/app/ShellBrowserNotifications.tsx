"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig, AuthState } from "@lib/auth/types";
import type { WidgetDockPosition } from "./FloatingWidgetDock";
import { getBrowserLanguageTag, getShellUiText } from "./shellUiText";

type NotificationPermissionValue = NotificationPermission | "unsupported";
type RegistrationStatus = "not_attempted" | "registered" | "failed";
type NotificationChannel = "browser_push" | "email" | "sms";
type FallbackChannel = "email" | "sms";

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
};

type BrowserNotificationState = {
  status: "checking" | "ready" | "needs_permission" | "blocked" | "unsupported" | "auth_required" | "error";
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
  getSupport: () => BrowserNotificationSupport;
  getContext: (input?: { threadId?: string; fallbackChannels?: FallbackChannel[] }) => BrowserNotificationContext;
  ensureRegistered: () => Promise<BrowserNotificationState>;
  requestPermissionAndRegister: () => Promise<BrowserNotificationState>;
  subscribe: (listener: (state: BrowserNotificationState) => void) => () => void;
};

type WindowWithBrowserNotifications = Window & {
  __SUNCOAST_BROWSER_NOTIFICATIONS__?: BrowserNotificationApi;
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

const SERVICE_WORKER_PATH = "/sw.js";
const SERVICE_WORKER_UPDATE_TIMEOUT_MS = 8000;
const BROWSER_PUSH_PUBLIC_KEY_ENDPOINT = "/api/notifications/browser-push-public-key";
const BROWSER_SUBSCRIPTION_ENDPOINT = "/api/notifications/browser-subscriptions";
const INSTALLATION_ID_STORAGE_KEY = "suncoast:shell:browser-notifications:installation-id:v1";
const SUBSCRIPTION_ID_STORAGE_KEY = "suncoast:shell:browser-notifications:subscription-id:v1";
const STATE_STORAGE_KEY = "suncoast:shell:browser-notifications:state:v1";
const EVENT_NAME = "suncoast-browser-notifications";
const FALLBACK_CHANNELS: FallbackChannel[] = ["email", "sms"];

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

function getOrCreateInstallationId(): string {
  if (typeof window === "undefined") {
    return "";
  }
  const existing = readStorageValue(INSTALLATION_ID_STORAGE_KEY);
  if (existing) {
    return existing;
  }
  const next = createUuid();
  writeStorageValue(INSTALLATION_ID_STORAGE_KEY, next);
  return next;
}

function fallbackReasonForBrowserPush(state: Omit<BrowserPushState, "fallback_required" | "fallback_reason">): string | null {
  if (state.available) {
    return null;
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
    user_id: stringFromRecords(records, ["x-hasura-user-id", "sub", "user_id", "userId", "id"]),
    email: email || (preferredUsername.includes("@") ? preferredUsername : ""),
    phone: stringFromRecords(records, ["phone_number", "phoneNumber", "phone", "mobile", "mobile_phone"]),
    display_name: stringFromRecords(records, ["name", "display_name", "displayName"]) || preferredUsername,
  };
}

function createBaseBrowserPushState(): BrowserPushState {
  const notificationSupported = typeof window !== "undefined" && "Notification" in window;
  const permission = notificationSupported ? Notification.permission : "unsupported";
  const subscriptionId = readStorageValue(SUBSCRIPTION_ID_STORAGE_KEY) || null;
  return withFallbackState({
    supported: false,
    available: false,
    reason: "not_checked",
    permission,
    secure_context: typeof window !== "undefined" ? Boolean(window.isSecureContext) : false,
    service_worker_supported: typeof navigator !== "undefined" && "serviceWorker" in navigator,
    push_manager_supported: typeof window !== "undefined" && "PushManager" in window,
    notification_supported: notificationSupported,
    service_worker_ready: false,
    browser_installation_id: getOrCreateInstallationId(),
    subscription_id: subscriptionId,
    registration_status: subscriptionId ? "registered" : "not_attempted",
    registration_error: null,
  });
}

function statusForBrowserPushState(state: BrowserPushState): BrowserNotificationState["status"] {
  if (!state.secure_context || !state.service_worker_supported || !state.push_manager_supported || !state.notification_supported) {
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
  const fallbackChannels = input?.fallbackChannels?.length ? input.fallbackChannels : FALLBACK_CHANNELS;
  return {
    context_id: contextId,
    thread_id: input?.threadId || `shell-browser-notifications:${contextId}`,
    requested_at: new Date().toISOString(),
    preferred_channels: state.browser_push.available ? ["browser_push", ...fallbackChannels] : [...fallbackChannels],
    fallback_channels: fallbackChannels,
    user: state.user,
    browser_push: { ...state.browser_push },
  };
}

function buildBrowserCapabilityPayload(
  browserPush: BrowserPushState,
  user: NotificationUserHint,
  isAnonymous: boolean,
  subscription?: BrowserPushSubscriptionJson & { endpoint?: string },
): Record<string, unknown> {
  const normalizedBrowserPush = withFallbackState(browserPush);
  const payload: Record<string, unknown> = {
    source: "suncoast-shell-app",
    browser_installation_id: normalizedBrowserPush.browser_installation_id,
    user_id: user.user_id || undefined,
    user_email: user.email || undefined,
    user_phone: user.phone || undefined,
    user_agent: window.navigator.userAgent,
    permission: normalizedBrowserPush.permission,
    supported: normalizedBrowserPush.supported,
    fallback_channels: FALLBACK_CHANNELS,
    capabilities: {
      source: "suncoast-shell-app",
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
  const payload = await response.json() as GraphQlEnvelope<TResponse> & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || `Request failed with HTTP ${response.status}.`);
  }
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((entry) => entry.message).filter(Boolean).join("; "));
  }
  return payload as TResponse;
}

async function postJson<TResponse>(url: string, body: Record<string, unknown>): Promise<TResponse> {
  return requestJson<TResponse>(url, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function waitForWorkerActivation(worker: ServiceWorker): Promise<void> {
  if (worker.state === "activated" || worker.state === "redundant") {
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
      if (worker.state === "activated" || worker.state === "redundant") {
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
  const nextWorker = registration.installing ?? registration.waiting;
  if (nextWorker) {
    await waitForWorkerActivation(nextWorker);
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
}: {
  config: AuthRuntimeConfig;
  position: string | null | undefined;
  standalone?: boolean;
}) {
  const resolvedPosition = normalizePosition(position);
  const [languageTag, setLanguageTag] = useState("en");
  const [authState, setAuthState] = useState<AuthState>(initialAuthState);
  const [state, setState] = useState<BrowserNotificationState>(() => createState(createBaseBrowserPushState(), initialAuthState));
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastError, setLastError] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef(state);
  const listenersRef = useRef(new Set<(state: BrowserNotificationState) => void>());
  const publicKeyPromiseRef = useRef<Promise<string> | null>(null);
  const registrationPromiseRef = useRef<{ promise: Promise<BrowserNotificationState>; requestPermission: boolean } | null>(null);
  const autoRegistrationKeyRef = useRef("");
  const uiText = useMemo(() => getShellUiText(languageTag), [languageTag]);

  const publishState = useCallback((nextState: BrowserNotificationState) => {
    stateRef.current = nextState;
    setState(nextState);
    writeStorageValue(STATE_STORAGE_KEY, JSON.stringify(nextState));
    for (const listener of listenersRef.current) {
      listener(nextState);
    }
    window.dispatchEvent(new CustomEvent(EVENT_NAME, {
      detail: {
        state: nextState,
        support: supportFromState(nextState),
        context: contextFromState(nextState),
      },
    }));
  }, []);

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
    await postJson<unknown>(
      BROWSER_SUBSCRIPTION_ENDPOINT,
      buildBrowserCapabilityPayload(browserPush, user, !authState.accessToken),
    );
  }, [authState.accessToken]);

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
  ): Promise<string> => {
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
    const response = await postJson<unknown>(
      BROWSER_SUBSCRIPTION_ENDPOINT,
      buildBrowserCapabilityPayload(
        registeredBrowserPush,
        user,
        !authState.accessToken,
        {
          endpoint,
          expirationTime: subscriptionJson.expirationTime ?? null,
          keys,
        },
      ),
    );
    const envelope = asRecord(response) ?? {};
    const body = asRecord(envelope.body) ?? envelope;
    const subscriptionId = asString(body.browser_subscription_id);
    if (!subscriptionId) {
      throw new Error("Notification service did not return a browser subscription id.");
    }
    writeStorageValue(SUBSCRIPTION_ID_STORAGE_KEY, subscriptionId);
    return subscriptionId;
  }, [authState.accessToken]);

  const runRegistration = useCallback(async (requestPermission: boolean): Promise<BrowserNotificationState> => {
    const baseBrowserPush = createBaseBrowserPushState();
    let nextBrowserPush: BrowserPushState = {
      ...baseBrowserPush,
      supported: baseBrowserPush.secure_context &&
        baseBrowserPush.service_worker_supported &&
        baseBrowserPush.push_manager_supported &&
        baseBrowserPush.notification_supported,
    };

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

    let permission = Notification.permission;
    if (permission === "default" && requestPermission) {
      permission = await Notification.requestPermission();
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

    try {
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        const publicKey = await loadPublicKey();
        if (!publicKey) {
          throw new Error("Browser push VAPID public key is not configured.");
        }
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToArrayBuffer(publicKey),
        });
      }
      const user = readUserHint(authState);
      const subscriptionId = await upsertSubscription(nextBrowserPush, user, subscription);
      nextBrowserPush = {
        ...nextBrowserPush,
        available: true,
        reason: "browser_push_registered",
        subscription_id: subscriptionId,
        registration_status: "registered",
        registration_error: null,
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
  }, [authState, loadPublicKey, publishState, reportBrowserCapabilityQuietly, upsertSubscription]);

  const ensureRegistered = useCallback(async (requestPermission: boolean): Promise<BrowserNotificationState> => {
    while (registrationPromiseRef.current) {
      const inFlight = registrationPromiseRef.current;
      if (!requestPermission || inFlight.requestPermission) {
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

  const onEnableNotifications = useCallback(() => {
    setBusy(true);
    setLastError("");
    void ensureRegistered(true)
      .then((nextState) => {
        if (nextState.status === "ready") {
          setMenuOpen(false);
        } else if (nextState.browser_push.registration_error) {
          setLastError(nextState.browser_push.registration_error);
        }
      })
      .catch((error) => {
        setLastError(error instanceof Error ? error.message : "Unable to enable browser notifications.");
      })
      .finally(() => setBusy(false));
  }, [ensureRegistered]);

  useEffect(() => {
    setLanguageTag(getBrowserLanguageTag());
  }, []);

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
    const api: BrowserNotificationApi = {
      getState: () => stateRef.current,
      getSupport: () => supportFromState(stateRef.current),
      getContext: (input) => contextFromState(stateRef.current, input),
      ensureRegistered: () => ensureRegistered(false),
      requestPermissionAndRegister: () => ensureRegistered(true),
      subscribe: (listener) => {
        listenersRef.current.add(listener);
        listener(stateRef.current);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
    };
    (window as WindowWithBrowserNotifications).__SUNCOAST_BROWSER_NOTIFICATIONS__ = api;
    window.dispatchEvent(new CustomEvent(EVENT_NAME, {
      detail: {
        state: stateRef.current,
        support: supportFromState(stateRef.current),
        context: contextFromState(stateRef.current),
      },
    }));
  }, [ensureRegistered]);

  useEffect(() => {
    const user = readUserHint(authState);
    const identityKey = authState.isAuthenticated
      ? user.user_id || user.email || user.display_name || "authenticated"
      : "anonymous";
    const permission = typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported";
    const autoRegistrationKey = `${identityKey}:${permission}`;
    if (autoRegistrationKeyRef.current === autoRegistrationKey) {
      return;
    }
    autoRegistrationKeyRef.current = autoRegistrationKey;
    void ensureRegistered(false);
  }, [authState.accessToken, authState.idToken, authState.isAuthenticated, ensureRegistered]);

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
    switch (state.status) {
      case "ready":
        return uiText.notificationsReadyText;
      case "blocked":
        return uiText.notificationsBlockedText;
      case "unsupported":
        return uiText.notificationsUnsupportedText;
      case "error":
        return state.browser_push.registration_error || uiText.notificationsErrorText;
      default:
        return uiText.notificationsPermissionText;
    }
  }, [state, uiText]);

  const canRequestPermission =
    state.status !== "ready" &&
    state.status !== "unsupported" &&
    state.status !== "blocked";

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
          <p className="shell-browser-notifications__meta">{uiText.notificationsPrivacyText}</p>
          {lastError ? <p className="shell-browser-notifications__error">{lastError}</p> : null}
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
            <button
              type="button"
              className="shell-browser-notifications__button shell-browser-notifications__button--primary"
              disabled={!canRequestPermission || busy}
              onClick={onEnableNotifications}
            >
              {busy ? uiText.notificationsEnablingAction : uiText.notificationsEnableAction}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
