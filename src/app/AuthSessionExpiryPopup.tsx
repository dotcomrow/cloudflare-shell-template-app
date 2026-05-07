"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig, AuthState, SuncoastAuthApi } from "@lib/auth/types";

const WARNING_BEFORE_EXPIRY_MS = 2 * 60 * 1000 + 30 * 1000; // 2m30s
const CLOCK_TICK_MS = 1_000;
const RECENT_ACTIVITY_WINDOW_MS = 60_000;
const AUTO_REFRESH_COOLDOWN_MS = 30_000;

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
  const lastActivityAtRef = useRef<number>(Date.now());
  const lastAutoRefreshAtRef = useRef<number>(0);
  const refreshInFlightRef = useRef(false);
  const expiryLogoutTriggeredRef = useRef(false);
  const [authState, setAuthState] = useState<AuthState>(defaultAuthState);
  const [nowMs, setNowMs] = useState<number>(Date.now());
  const [popupLocked, setPopupLocked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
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

    const markActivity = () => {
      lastActivityAtRef.current = Date.now();
    };

    window.addEventListener("pointerdown", markActivity, { passive: true });
    window.addEventListener("keydown", markActivity, { passive: true });
    window.addEventListener("mousemove", markActivity, { passive: true });
    window.addEventListener("wheel", markActivity, { passive: true });
    window.addEventListener("touchstart", markActivity, { passive: true });
    window.addEventListener("scroll", markActivity, { passive: true });

    return () => {
      window.clearInterval(clock);
      window.removeEventListener("pointerdown", markActivity);
      window.removeEventListener("keydown", markActivity);
      window.removeEventListener("mousemove", markActivity);
      window.removeEventListener("wheel", markActivity);
      window.removeEventListener("touchstart", markActivity);
      window.removeEventListener("scroll", markActivity);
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
    config.profileReferrer,
    config.profileReferrerUriExternal,
    config.profileReferrerUriInternal,
    config.redirectUri,
    config.postLogoutRedirectUri,
  ]);

  const { showPopup, isExpired, remainingMs, inWarningWindow, hasRecentActivity, shouldOpenByPolicy } =
    useMemo(() => {
      if (!authState.isAuthenticated || !authState.accessToken) {
        return {
          showPopup: false,
          isExpired: false,
          remainingMs: 0,
          inWarningWindow: false,
          hasRecentActivity: false,
          shouldOpenByPolicy: false,
        };
      }
      const expiresAt = authState.expiresAt;
      if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) {
        return {
          showPopup: false,
          isExpired: false,
          remainingMs: 0,
          inWarningWindow: false,
          hasRecentActivity: false,
          shouldOpenByPolicy: false,
        };
      }

      const remaining = expiresAt - nowMs;
      const expired = remaining <= 0;
      const warningWindow = remaining <= WARNING_BEFORE_EXPIRY_MS;
      const recentActivity = nowMs - lastActivityAtRef.current <= RECENT_ACTIVITY_WINDOW_MS;
      const policyOpen = expired || (warningWindow && !recentActivity);
      return {
        showPopup: popupLocked || policyOpen,
        isExpired: expired,
        remainingMs: remaining,
        inWarningWindow: warningWindow,
        hasRecentActivity: recentActivity,
        shouldOpenByPolicy: policyOpen,
      };
    }, [authState, nowMs, popupLocked]);

  useEffect(() => {
    if (!authState.isAuthenticated || !authState.accessToken) {
      setPopupLocked(false);
      return;
    }
    if (shouldOpenByPolicy && !popupLocked) {
      setPopupLocked(true);
    }
  }, [authState.accessToken, authState.isAuthenticated, popupLocked, shouldOpenByPolicy]);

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

  const runRefresh = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      const auth = authRef.current;
      if (!auth || signingOut || refreshInFlightRef.current) {
        return false;
      }
      refreshInFlightRef.current = true;
      if (!silent) {
        setRefreshing(true);
        setRefreshError("");
      }
      try {
        const ok = await auth.refreshSession(true);
        if (ok) {
          setRefreshError("");
          if (!silent) {
            setPopupLocked(false);
          }
        } else if (!silent) {
          setRefreshError("Session refresh failed. Sign in again if needed.");
        }
        return ok;
      } catch (error) {
        if (!silent) {
          setRefreshError(error instanceof Error ? error.message : "Session refresh failed.");
        }
        return false;
      } finally {
        refreshInFlightRef.current = false;
        if (!silent) {
          setRefreshing(false);
        }
      }
    },
    [signingOut],
  );

  const runLogout = useCallback(async () => {
    const auth = authRef.current;
    if (!auth || signingOut) {
      return;
    }
    setSigningOut(true);
    setRefreshError("");
    try {
      await auth.logout();
    } catch (error) {
      setRefreshError(error instanceof Error ? error.message : "Log out failed.");
      setSigningOut(false);
    }
  }, [signingOut]);

  useEffect(() => {
    if (
      !inWarningWindow ||
      isExpired ||
      !hasRecentActivity ||
      signingOut ||
      popupLocked ||
      showPopup
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastAutoRefreshAtRef.current < AUTO_REFRESH_COOLDOWN_MS) {
      return;
    }
    lastAutoRefreshAtRef.current = now;
    void runRefresh({ silent: true });
  }, [hasRecentActivity, inWarningWindow, isExpired, popupLocked, runRefresh, showPopup, signingOut]);

  useEffect(() => {
    if (!isExpired) {
      expiryLogoutTriggeredRef.current = false;
      return;
    }
    if (expiryLogoutTriggeredRef.current) {
      return;
    }
    expiryLogoutTriggeredRef.current = true;
    void runLogout();
  }, [isExpired, runLogout]);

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
            ref={refreshButtonRef}
            type="button"
            className="shell-auth-session-popup__button shell-auth-session-popup__button--primary"
            onClick={() => {
              void runRefresh();
            }}
            disabled={refreshing || signingOut}
          >
            {refreshing ? "Refreshing..." : "Refresh Session"}
          </button>
          <button
            type="button"
            className="shell-auth-session-popup__button shell-auth-session-popup__button--secondary"
            onClick={() => {
              void runLogout();
            }}
            disabled={refreshing || signingOut}
          >
            {signingOut ? "Signing out..." : "Log Out"}
          </button>
        </div>
      </aside>
    </div>
  );
}
