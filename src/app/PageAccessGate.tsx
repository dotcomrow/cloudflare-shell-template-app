"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import { hasRequiredRole } from "@lib/auth/roles";
import type { AuthRuntimeConfig, AuthState } from "@lib/auth/types";

type GatePhase = "allowed" | "checking" | "redirecting" | "denied" | "error";
const DEFAULT_GATEWAY_START_PATH = "/start";
const FORCE_LOGIN_ATTEMPT_MARKER_KEY = "suncoast.force_login.bootstrap_attempt";
const FORCE_LOGIN_RECENT_ATTEMPT_WINDOW_MS = 60000;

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

export default function PageAccessGate({
  config,
  forceLoginForPageAccess,
  requiredRoleForPageAccess,
}: {
  config: AuthRuntimeConfig;
  forceLoginForPageAccess: boolean;
  requiredRoleForPageAccess?: string;
}) {
  const requiredRole = normalizeRequiredRole(requiredRoleForPageAccess);
  const [authState, setAuthState] = useState<AuthState>(initialAuthState);
  const [phase, setPhase] = useState<GatePhase>(
    forceLoginForPageAccess ? "checking" : "allowed",
  );
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const authRef = useRef<ReturnType<typeof ensureSuncoastAuth> | null>(null);
  const attemptedLoginRef = useRef(false);
  const loginInFlightRef = useRef(false);

  const startGatewayLogin = useCallback(
    (returnTo: string): boolean => {
      const gatewayStartUrl = getGatewayStartUrl(config, returnTo);
      if (!gatewayStartUrl) {
        return false;
      }
      attemptedLoginRef.current = true;
      loginInFlightRef.current = true;
      setPhase("redirecting");
      setMessage("Redirecting to sign-in...");
      window.location.assign(gatewayStartUrl);
      return true;
    },
    [config],
  );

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
    const unsubscribe = auth.subscribe((nextState) => {
      setAuthState(nextState);
    });
    return () => {
      unsubscribe();
      setAuthReady(false);
      if (authRef.current === auth) {
        authRef.current = null;
      }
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
  ]);

  const startLogin = useCallback(async (): Promise<boolean> => {
    const auth = authRef.current;
    if (!auth || loginInFlightRef.current) {
      return startGatewayLogin(window.location.href);
    }
    loginInFlightRef.current = true;
    attemptedLoginRef.current = true;
    setPhase("redirecting");
    setMessage("Redirecting to sign-in...");
    try {
      await auth.login({ returnTo: window.location.href });
      return true;
    } catch (error) {
      if (startGatewayLogin(window.location.href)) {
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
      setPhase("allowed");
      setMessage("");
      return;
    }
    if (!config.enabled) {
      if (!attemptedLoginRef.current) {
        if (startGatewayLogin(window.location.href)) {
          return;
        }
      }
      setPhase("error");
      setMessage("This page requires login, but auth login endpoints are not configured.");
      return;
    }

    if (!authReady) {
      setPhase("checking");
      setMessage("Preparing sign-in...");
      return;
    }

    if (
      !attemptedLoginRef.current &&
      hadRecentForceLoginAttempt(window.location.href, FORCE_LOGIN_RECENT_ATTEMPT_WINDOW_MS)
    ) {
      attemptedLoginRef.current = true;
    }

    const hasAnyToken = Boolean(authState.accessToken || authState.idToken);
    if (!authState.isAuthenticated || !hasAnyToken) {
      if (authState.status === "authenticating") {
        setPhase("redirecting");
        setMessage("Redirecting to sign-in...");
        return;
      }
      if (!attemptedLoginRef.current) {
        void startLogin();
        return;
      }
      setPhase("denied");
      setMessage("Sign in is required to access this page.");
      return;
    }

    if (requiredRole) {
      const allowed = hasRequiredRole(requiredRole, authState.accessToken, authState.idToken);
      if (!allowed) {
        if (!attemptedLoginRef.current) {
          void startLogin();
          return;
        }
        setPhase("denied");
        setMessage(
          `Your signed-in account is missing the required role: ${requiredRole}. If multiple identity providers are configured, choose "Try Another Sign-In" to use a different provider. If only one provider is configured, this account is not allowed to access this page.`,
        );
        return;
      }
    }

    loginInFlightRef.current = false;
    setPhase("allowed");
    setMessage("");
  }, [
    authState.accessToken,
    authState.idToken,
    authState.isAuthenticated,
    authState.status,
    authReady,
    config.enabled,
    forceLoginForPageAccess,
    requiredRole,
    startGatewayLogin,
    startLogin,
  ]);

  const onTryAnotherSignIn = async () => {
    const auth = authRef.current;
    if (!auth || busy) {
      return;
    }
    setBusy(true);
    setMessage("");
    attemptedLoginRef.current = false;
    loginInFlightRef.current = false;
    try {
      await auth.logout({ localOnly: true });
    } catch {
      // Ignore local logout errors and continue with login attempt.
    }
    setBusy(false);
    await startLogin();
  };

  const onSignOut = async () => {
    const auth = authRef.current;
    if (!auth || busy) {
      return;
    }
    setBusy(true);
    try {
      await auth.logout();
    } catch (error) {
      setBusy(false);
      setPhase("error");
      setMessage(error instanceof Error ? error.message : "Unable to sign out.");
    }
  };

  if (phase === "allowed") {
    return null;
  }

  const isResolving = phase === "checking" || phase === "redirecting";
  const headingText = isResolving ? "Checking access" : phase === "error" ? "Login unavailable" : "Access denied";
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
        <p className="shell-page-access-gate__message">{detailText}</p>
        {!isResolving ? (
          <div className="shell-page-access-gate__actions">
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
          </div>
        ) : null}
      </section>
    </div>
  );
}
