"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import { hasRequiredRole } from "@lib/auth/roles";
import type { AuthRuntimeConfig, AuthState } from "@lib/auth/types";
import {
  createClientLogger,
  summarizeAuthConfigForLog,
  summarizeAuthStateForLog,
  summarizeUrlForLog,
} from "@lib/cms/logging";

type GatePhase = "allowed" | "checking" | "redirecting" | "denied" | "error";
const DEFAULT_GATEWAY_START_PATH = "/start";
const DEFAULT_GATEWAY_CODE_PARAM = "gateway_code";
const DEFAULT_CALLBACK_PATH = "/auth/callback";
const FORCE_LOGIN_ATTEMPT_MARKER_KEY = "suncoast.force_login.bootstrap_attempt";
const FORCE_LOGIN_RECENT_ATTEMPT_WINDOW_MS = 60000;
const SESSION_KEY_RETURN_TO = "suncoast.auth.return_to";
const ACCESS_DENIED_TERMINAL_MARKER_KEY = "suncoast.force_login.access_denied_terminal";
const log = createClientLogger("page-access-gate");

type ForceLoginAttemptMarker = {
  url: string;
  ts: number;
  reason?: string;
};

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

function normalizeRequiredRole(value: string | undefined): string {
  const normalized = (value ?? "").trim();
  if (!normalized) {
    return "";
  }
  if (normalized.toLowerCase() === "none") {
    return "";
  }
  return normalized;
}

function resolveGatewayAppSlug(rawAppSlug: string | undefined): string {
  const configured = (rawAppSlug ?? "").trim();
  if (!configured) {
    return "";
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

function normalizePath(value: string | undefined, fallback: string): string {
  const source = (value ?? "").trim();
  if (!source) {
    return fallback;
  }
  return source.startsWith("/") ? source : `/${source}`;
}

function getGatewayStartUrl(config: AuthRuntimeConfig, returnTo: string): string {
  const baseUrl = (config.gatewayUrl ?? "").trim();
  const appSlug = resolveGatewayAppSlug(config.gatewayAppSlug);
  if (!baseUrl || !appSlug) {
    return "";
  }
  try {
    const startPath = normalizePath(config.gatewayStartPath, DEFAULT_GATEWAY_START_PATH);
    const url = new URL(startPath, baseUrl);
    url.searchParams.set("app", appSlug);
    url.searchParams.set("return_to", returnTo);
    return url.toString();
  } catch {
    return "";
  }
}

function getAuthCallbackUrl(config: AuthRuntimeConfig): string {
  const explicit = (config.redirectUri ?? "").trim();
  if (explicit) {
    return explicit;
  }
  if (typeof window === "undefined") {
    return DEFAULT_CALLBACK_PATH;
  }
  return new URL(DEFAULT_CALLBACK_PATH, window.location.origin).toString();
}

function hasInlineCallbackParams(config: AuthRuntimeConfig): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const url = new URL(window.location.href);
    const gatewayCodeParam = (config.gatewayCodeParam ?? "").trim() || DEFAULT_GATEWAY_CODE_PARAM;
    return Boolean(
      (url.searchParams.get(gatewayCodeParam) ?? "").trim() ||
      (url.searchParams.get("code") ?? "").trim() ||
      (url.searchParams.get("error") ?? "").trim(),
    );
  } catch {
    return false;
  }
}

function rememberReturnToCurrentPage(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.setItem(SESSION_KEY_RETURN_TO, window.location.href);
  } catch {
    // Ignore storage write errors.
  }
}

function normalizeUrlForMarker(value: string): string {
  const source = value.trim();
  if (!source) {
    return "";
  }
  if (typeof window === "undefined") {
    return source;
  }
  try {
    const parsed = new URL(source, window.location.origin);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return source;
  }
}

function markTerminalAccessDenied(url: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.setItem(
      ACCESS_DENIED_TERMINAL_MARKER_KEY,
      JSON.stringify({ url: normalizeUrlForMarker(url), ts: Date.now() }),
    );
  } catch {
    // Ignore storage write errors.
  }
}

function markForceLoginAttempt(url: string, reason: string): void {
  if (typeof window === "undefined") {
    return;
  }

  const marker: ForceLoginAttemptMarker = {
    url: url.trim(),
    ts: Date.now(),
    reason: reason.trim(),
  };

  try {
    window.sessionStorage.setItem(FORCE_LOGIN_ATTEMPT_MARKER_KEY, JSON.stringify(marker));
  } catch {
    // Ignore storage write errors.
  }
}

function consumeTerminalAccessDenied(url: string): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  let raw = "";
  try {
    raw = window.sessionStorage.getItem(ACCESS_DENIED_TERMINAL_MARKER_KEY) ?? "";
  } catch {
    return false;
  }

  if (!raw) {
    return false;
  }

  try {
    window.sessionStorage.removeItem(ACCESS_DENIED_TERMINAL_MARKER_KEY);
  } catch {
    // Ignore storage write errors.
  }

  try {
    const parsed = JSON.parse(raw) as { url?: unknown } | null;
    if (!parsed || typeof parsed !== "object") {
      return false;
    }
    if (typeof parsed.url !== "string") {
      return false;
    }
    return parsed.url.trim() === normalizeUrlForMarker(url);
  } catch {
    return false;
  }
}

function normalizeActionValue(value: string | undefined): string {
  const normalized = (value ?? "").trim();
  return normalized.length > 0 ? normalized : "";
}

function clearAccessGateMarkers(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.removeItem(FORCE_LOGIN_ATTEMPT_MARKER_KEY);
    window.sessionStorage.removeItem(ACCESS_DENIED_TERMINAL_MARKER_KEY);
  } catch {
    // Ignore storage write errors.
  }
}

function hadRecentForceLoginAttempt(url: string, windowMs: number): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  let raw = "";
  try {
    raw = window.sessionStorage.getItem(FORCE_LOGIN_ATTEMPT_MARKER_KEY) ?? "";
  } catch {
    return false;
  }

  if (!raw) {
    return false;
  }

  try {
    const parsed = JSON.parse(raw) as { url?: unknown; ts?: unknown } | null;
    if (!parsed || typeof parsed !== "object") {
      return false;
    }
    if (typeof parsed.url !== "string" || parsed.url.trim() !== url.trim()) {
      return false;
    }
    const timestamp = Number(parsed.ts);
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
      return false;
    }
    return Date.now() - timestamp < windowMs;
  } catch {
    return false;
  }
}

function getRecentForceLoginAttemptMsRemaining(url: string, windowMs: number): number | null {
  if (typeof window === "undefined") {
    return null;
  }

  let raw = "";
  try {
    raw = window.sessionStorage.getItem(FORCE_LOGIN_ATTEMPT_MARKER_KEY) ?? "";
  } catch {
    return null;
  }

  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as ForceLoginAttemptMarker | null;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    if (typeof parsed.url !== "string" || parsed.url.trim() !== url.trim()) {
      return null;
    }
    const timestamp = Number(parsed.ts);
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
      return null;
    }
    const elapsedMs = Date.now() - timestamp;
    if (elapsedMs >= windowMs) {
      return null;
    }
    return Math.max(0, windowMs - elapsedMs);
  } catch {
    return null;
  }
}

export default function PageAccessGate({
  config,
  forceLoginForPageAccess,
  requiredRoleForPageAccess,
  accessDeniedActionLabel,
  accessDeniedActionUrl,
}: {
  config: AuthRuntimeConfig;
  forceLoginForPageAccess: boolean;
  requiredRoleForPageAccess?: string;
  accessDeniedActionLabel?: string;
  accessDeniedActionUrl?: string;
}) {
  const requiredRole = normalizeRequiredRole(requiredRoleForPageAccess);
  const actionLabel = normalizeActionValue(accessDeniedActionLabel);
  const actionUrl = normalizeActionValue(accessDeniedActionUrl);
  const hasTerminalAction = Boolean(actionLabel && actionUrl);
  const [authState, setAuthState] = useState<AuthState>(initialAuthState);
  const [phase, setPhase] = useState<GatePhase>(
    forceLoginForPageAccess ? "checking" : "allowed",
  );
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [terminalDenied, setTerminalDenied] = useState(false);
  const authRef = useRef<ReturnType<typeof ensureSuncoastAuth> | null>(null);
  const previousPhaseRef = useRef<GatePhase | null>(null);
  const attemptedLoginRef = useRef(false);
  const loginInFlightRef = useRef(false);
  const logoutInFlightRef = useRef(false);

  const startGatewayLogin = useCallback(
    (): boolean => {
      rememberReturnToCurrentPage();
      const gatewayStartUrl = getGatewayStartUrl(config, getAuthCallbackUrl(config));
      if (!gatewayStartUrl) {
        log.warn("gateway_login_start_url_missing", {
          config: summarizeAuthConfigForLog(config as unknown as Record<string, unknown>),
        });
        return false;
      }
      attemptedLoginRef.current = true;
      loginInFlightRef.current = true;
      markForceLoginAttempt(window.location.href, "gateway");
      setPhase("redirecting");
      setMessage("Redirecting to sign-in...");
      log.info("redirecting_to_gateway_login", {
        gatewayStartUrl: summarizeUrlForLog(gatewayStartUrl),
      });
      window.location.assign(gatewayStartUrl);
      return true;
    },
    [config],
  );

  useEffect(() => {
    const previousPhase = previousPhaseRef.current;
    if (previousPhase !== phase) {
      previousPhaseRef.current = phase;
      log.info("gate_phase_changed", {
        previousPhase,
        phase,
        message,
        requiredRole,
        authState: summarizeAuthStateForLog(authState as unknown as Record<string, unknown>),
      });
    }
  }, [authState, message, phase, requiredRole]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const pendingClass = "shell-force-login-pending";
    if (!forceLoginForPageAccess || phase === "allowed") {
      document.documentElement.classList.remove(pendingClass);
      return;
    }
    document.documentElement.classList.add(pendingClass);
    return () => {
      document.documentElement.classList.remove(pendingClass);
    };
  }, [forceLoginForPageAccess, phase]);

  useEffect(() => {
    const auth = ensureSuncoastAuth(config);
    authRef.current = auth;
    setAuthReady(true);
    setAuthState(auth.getState());
    log.info("gate_auth_initialized", {
      config: summarizeAuthConfigForLog(config as unknown as Record<string, unknown>),
      state: summarizeAuthStateForLog(auth.getState() as unknown as Record<string, unknown>),
      forceLoginForPageAccess,
      requiredRole,
    });
    const unsubscribe = auth.subscribe((nextState) => {
      setAuthState(nextState);
      log.debug("gate_auth_state_update", {
        state: summarizeAuthStateForLog(nextState as unknown as Record<string, unknown>),
      });
    });
    return () => {
      unsubscribe();
      setAuthReady(false);
      if (authRef.current === auth) {
        authRef.current = null;
      }
      log.info("gate_auth_unsubscribed");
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
    config.profileReferrer,
    config.profileReferrerUriExternal,
    config.profileReferrerUriInternal,
    config.redirectUri,
    config.postLogoutRedirectUri,
    forceLoginForPageAccess,
    requiredRole,
  ]);

  const startLogin = useCallback(async (): Promise<boolean> => {
    const auth = authRef.current;
    if (!auth || loginInFlightRef.current) {
      log.warn("runtime_login_unavailable_fallback_gateway");
      return startGatewayLogin();
    }
    loginInFlightRef.current = true;
    attemptedLoginRef.current = true;
    markForceLoginAttempt(window.location.href, "runtime");
    setPhase("redirecting");
    setMessage("Redirecting to sign-in...");
    log.info("runtime_login_started", {
      returnTo: summarizeUrlForLog(window.location.href),
    });
    try {
      await auth.login({ returnTo: window.location.href });
      log.info("runtime_login_triggered");
      return true;
    } catch (error) {
      log.warn("runtime_login_failed", {
        error: error instanceof Error ? error.message : "Unknown error",
      });
      if (startGatewayLogin()) {
        return true;
      }
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Unable to start sign-in.");
      loginInFlightRef.current = false;
      return false;
    }
  }, [startGatewayLogin]);

  useEffect(() => {
    if (!forceLoginForPageAccess) {
      log.debug("gate_bypassed_force_login_disabled");
      setPhase("allowed");
      setMessage("");
      setTerminalDenied(false);
      return;
    }
    if (!config.enabled) {
      if (!attemptedLoginRef.current) {
        if (startGatewayLogin()) {
          return;
        }
      }
      log.error("gate_auth_not_configured");
      setPhase("error");
      setMessage("This page requires login, but auth login endpoints are not configured.");
      return;
    }

    if (!authReady) {
      setPhase("checking");
      setMessage("Preparing sign-in...");
      return;
    }

    if (logoutInFlightRef.current) {
      log.debug("gate_waiting_logout_inflight");
      setPhase("redirecting");
      setMessage("Signing out...");
      return;
    }

    const recentAttemptRemainingMs = getRecentForceLoginAttemptMsRemaining(
      window.location.href,
      FORCE_LOGIN_RECENT_ATTEMPT_WINDOW_MS,
    );

    if (
      !attemptedLoginRef.current &&
      hadRecentForceLoginAttempt(window.location.href, FORCE_LOGIN_RECENT_ATTEMPT_WINDOW_MS)
    ) {
      attemptedLoginRef.current = true;
    }

    if (!terminalDenied && consumeTerminalAccessDenied(window.location.href)) {
      attemptedLoginRef.current = true;
      loginInFlightRef.current = true;
      logoutInFlightRef.current = false;
      log.warn("gate_terminal_access_denied_marker_consumed");
      setTerminalDenied(true);
      setPhase("denied");
      setMessage("Access denied.");
      return;
    }

    if (terminalDenied) {
      log.warn("gate_terminal_access_denied");
      setPhase("denied");
      setMessage("Access denied.");
      return;
    }

    if (hasInlineCallbackParams(config)) {
      if (authState.isAuthenticated) {
        // Callback exchange finished and tokens are available.
      } else if (authState.status === "error") {
        log.error("gate_callback_error_state", { error: authState.error });
        setPhase("error");
        setMessage(authState.error ?? "Unable to finish sign-in.");
        return;
      } else {
        log.debug("gate_callback_in_progress");
        setPhase("checking");
        setMessage("Finishing sign-in...");
        return;
      }
    }

    const hasAnyToken = Boolean(authState.accessToken || authState.idToken);
    if (!authState.isAuthenticated || !hasAnyToken) {
      if (authState.status === "error") {
        log.error("gate_auth_error_state", { error: authState.error });
        setPhase("error");
        setMessage(authState.error ?? "Unable to finish sign-in.");
        return;
      }
      if (authState.status === "authenticating") {
        log.debug("gate_waiting_authenticating");
        setPhase("redirecting");
        setMessage("Redirecting to sign-in...");
        return;
      }
      if (recentAttemptRemainingMs !== null) {
        log.debug("gate_waiting_recent_attempt", { recentAttemptRemainingMs });
        setPhase("checking");
        setMessage("Signing in...");
        return;
      }
      if (!attemptedLoginRef.current) {
        log.info("gate_trigger_login_attempt");
        void startLogin();
        return;
      }
      log.warn("gate_denied_no_tokens_after_attempt");
      setPhase("denied");
      setMessage("Sign in is required to access this page.");
      return;
    }

    if (requiredRole) {
      const allowed = hasRequiredRole(requiredRole, authState.accessToken, authState.idToken);
      if (!allowed) {
        log.warn("gate_denied_missing_required_role", {
          requiredRole,
          authState: summarizeAuthStateForLog(authState as unknown as Record<string, unknown>),
        });
        setPhase("denied");
        setMessage(
          `Your signed-in account is missing the required role: ${requiredRole}. If multiple identity providers are configured, choose "Try Another Sign-In" to use a different provider. If only one provider is configured, this account is not allowed to access this page.`,
        );
        return;
      }
    }

    log.info("gate_access_allowed");
    loginInFlightRef.current = false;
    clearAccessGateMarkers();
    setPhase("allowed");
    setMessage("");
  }, [
    authState,
    authState.accessToken,
    authState.error,
    authState.idToken,
    authState.isAuthenticated,
    authState.status,
    authReady,
    config,
    config.enabled,
    forceLoginForPageAccess,
    requiredRole,
    startGatewayLogin,
    startLogin,
    terminalDenied,
  ]);

  const onTryAnotherSignIn = async () => {
    const auth = authRef.current;
    if (!auth || busy) {
      return;
    }
    clearAccessGateMarkers();
    setBusy(true);
    attemptedLoginRef.current = true;
    loginInFlightRef.current = true;
    logoutInFlightRef.current = true;
    setPhase("redirecting");
    setMessage("Signing out...");
    log.info("gate_try_another_signin");
    try {
      await auth.logout();
      return;
    } catch (error) {
      log.error("gate_try_another_signin_failed", {
        error: error instanceof Error ? error.message : "Unknown error",
      });
      setBusy(false);
      loginInFlightRef.current = false;
      logoutInFlightRef.current = false;
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Unable to sign out for account switch.");
      return;
    }
  };

  const onSignOut = async () => {
    const auth = authRef.current;
    if (!auth || busy) {
      return;
    }
    setBusy(true);
    attemptedLoginRef.current = true;
    loginInFlightRef.current = true;
    logoutInFlightRef.current = true;
    markTerminalAccessDenied(window.location.href);
    setPhase("redirecting");
    setMessage("Signing out...");
    log.info("gate_signout_requested");
    try {
      await auth.logout();
    } catch (error) {
      log.error("gate_signout_failed", {
        error: error instanceof Error ? error.message : "Unknown error",
      });
      setBusy(false);
      loginInFlightRef.current = false;
      logoutInFlightRef.current = false;
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Unable to sign out.");
    }
  };

  if (phase === "allowed") {
    return null;
  }

  const isResolving = phase === "checking" || phase === "redirecting";
  const showInteractiveActions = !terminalDenied;
  const showTerminalAction = terminalDenied && hasTerminalAction;
  const showActions = !isResolving && (showInteractiveActions || showTerminalAction);
  const headingText = isResolving ? "Signing in" : phase === "error" ? "Login unavailable" : "Access denied";
  const detailText = message
    || (
      isResolving
        ? "Please wait while access requirements are evaluated."
        : "You are not authorized to view this page."
    );

  return (
    <div className="shell-page-access-gate" role="presentation">
      <div className="shell-page-access-gate__backdrop" />
      <section
        className="shell-page-access-gate__panel"
        role="dialog"
        aria-modal="true"
        aria-live="assertive"
        aria-labelledby="shell-page-access-gate-title"
      >
        <h2 id="shell-page-access-gate-title" className="shell-page-access-gate__title">
          {headingText}
        </h2>
        {isResolving ? <span className="shell-page-access-gate__spinner" aria-hidden="true" /> : null}
        <p className="shell-page-access-gate__message">{detailText}</p>
        {showActions ? (
          <div className="shell-page-access-gate__actions">
            {showInteractiveActions ? (
              <>
                <button
                  type="button"
                  className="shell-page-access-gate__action shell-page-access-gate__action--primary"
                  onClick={() => {
                    void onTryAnotherSignIn();
                  }}
                  disabled={busy}
                >
                  {busy ? "Working..." : "Try Another Sign-In"}
                </button>
                <button
                  type="button"
                  className="shell-page-access-gate__action"
                  onClick={() => {
                    void onSignOut();
                  }}
                  disabled={busy}
                >
                  Sign Out
                </button>
              </>
            ) : null}
            {showTerminalAction ? (
              <button
                type="button"
                className="shell-page-access-gate__action shell-page-access-gate__action--primary"
                onClick={() => {
                  window.location.assign(actionUrl);
                }}
              >
                {actionLabel}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
