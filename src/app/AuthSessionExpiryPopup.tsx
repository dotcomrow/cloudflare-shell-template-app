"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig, AuthState, SuncoastAuthApi } from "@lib/auth/types";

const WARNING_BEFORE_EXPIRY_MS = 2 * 60 * 1000 + 30 * 1000; // 2m30s
const CLOCK_TICK_MS = 1_000;

const defaultAuthState: AuthState = {
  status: "idle",
  isAuthenticated: false,
  accessToken: "",
  idToken: "",
  refreshToken: "",
  expiresAt: null,
  profile: null,
  error: null,
};

function formatCountdown(remainingMs: number): string {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutesPart = Math.floor(seconds / 60);
  const secondsPart = seconds % 60;
  return `${String(minutesPart).padStart(2, "0")}:${String(secondsPart).padStart(2, "0")}`;
}

export default function AuthSessionExpiryPopup({ config }: { config: AuthRuntimeConfig }) {
  const authRef = useRef<SuncoastAuthApi | null>(null);
  const refreshButtonRef = useRef<HTMLButtonElement | null>(null);
  const [authState, setAuthState] = useState<AuthState>(defaultAuthState);
  const [nowMs, setNowMs] = useState<number>(Date.now());
  const [dismissedForExpiresAt, setDismissedForExpiresAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");

  useEffect(() => {
    const auth = ensureSuncoastAuth(config);
    authRef.current = auth;
    setAuthState(auth.getState());

    const unsubscribe = auth.subscribe((nextState) => {
      setAuthState(nextState);
    });

    const clock = window.setInterval(() => {
      setNowMs(Date.now());
    }, CLOCK_TICK_MS);

    return () => {
      window.clearInterval(clock);
      unsubscribe();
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
    config.redirectUri,
    config.postLogoutRedirectUri,
  ]);

  useEffect(() => {
    if (!authState.expiresAt || dismissedForExpiresAt === null) {
      return;
    }
    if (authState.expiresAt !== dismissedForExpiresAt) {
      setDismissedForExpiresAt(null);
    }
  }, [authState.expiresAt, dismissedForExpiresAt]);

  const { showPopup, isExpired, remainingMs } = useMemo(() => {
    if (!authState.isAuthenticated || !authState.accessToken) {
      return { showPopup: false, isExpired: false, remainingMs: 0 };
    }
    const expiresAt = authState.expiresAt;
    if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) {
      return { showPopup: false, isExpired: false, remainingMs: 0 };
    }

    const remaining = expiresAt - nowMs;
    const expired = remaining <= 0;
    const warningWindow = remaining <= WARNING_BEFORE_EXPIRY_MS;
    const dismissedForCurrentToken = dismissedForExpiresAt === expiresAt;
    const shouldShow = (expired || warningWindow) && !dismissedForCurrentToken;
    return {
      showPopup: shouldShow,
      isExpired: expired,
      remainingMs: remaining,
    };
  }, [authState, nowMs, dismissedForExpiresAt]);

  useEffect(() => {
    if (!showPopup) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      refreshButtonRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [showPopup]);

  const runRefresh = async () => {
    const auth = authRef.current;
    if (!auth || refreshing) {
      return;
    }
    setRefreshing(true);
    setRefreshError("");
    try {
      const ok = await auth.refreshSession(true);
      if (!ok) {
        setRefreshError("Session refresh failed. Sign in again if needed.");
      }
    } catch (error) {
      setRefreshError(error instanceof Error ? error.message : "Session refresh failed.");
    } finally {
      setRefreshing(false);
    }
  };

  if (!showPopup) {
    return null;
  }

  return (
    <div className="shell-auth-session-modal" role="presentation">
      <div className="shell-auth-session-modal__backdrop" />
      <aside
        className="shell-auth-session-popup"
        role="dialog"
        aria-modal="true"
        aria-live="assertive"
        aria-labelledby="shell-auth-session-title"
      >
        <p id="shell-auth-session-title" className="shell-auth-session-popup__title">
          {isExpired ? "Session expired" : "Session expiring soon"}
        </p>
        <p className="shell-auth-session-popup__text">
          {isExpired
            ? "Your session has expired."
            : `Your session will expire in ${formatCountdown(remainingMs)}.`}
        </p>
        {refreshError ? <p className="shell-auth-session-popup__error">{refreshError}</p> : null}
        <div className="shell-auth-session-popup__actions">
          <button
            type="button"
            className="shell-auth-session-popup__button shell-auth-session-popup__button--secondary"
            onClick={() => {
              if (authState.expiresAt) {
                setDismissedForExpiresAt(authState.expiresAt);
              }
            }}
          >
            Dismiss
          </button>
          <button
            ref={refreshButtonRef}
            type="button"
            className="shell-auth-session-popup__button shell-auth-session-popup__button--primary"
            onClick={() => {
              void runRefresh();
            }}
            disabled={refreshing}
          >
            {refreshing ? "Refreshing..." : "Refresh Session"}
          </button>
        </div>
      </aside>
    </div>
  );
}
