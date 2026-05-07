"use client";

import { useEffect } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig } from "@lib/auth/types";

const AUTO_LOGOUT_MIN_WAIT_MS = 250;

export default function AuthRuntimeInitializer({ config }: { config: AuthRuntimeConfig }) {
  useEffect(() => {
    const auth = ensureSuncoastAuth(config);

    let logoutTimer: number | null = null;
    let active = true;
    let logoutInFlight = false;

    const clearLogoutTimer = () => {
      if (logoutTimer !== null) {
        window.clearTimeout(logoutTimer);
        logoutTimer = null;
      }
    };

    const computeLogoutDelayMs = (): number | null => {
      const state = auth.getState();
      if (!state.isAuthenticated || !state.accessToken) {
        return null;
      }
      if (typeof state.expiresAt !== "number" || !Number.isFinite(state.expiresAt)) {
        return null;
      }
      const remaining = state.expiresAt - Date.now();
      if (remaining <= 0) {
        return AUTO_LOGOUT_MIN_WAIT_MS;
      }
      return Math.max(AUTO_LOGOUT_MIN_WAIT_MS, remaining);
    };

    const runLogout = async (): Promise<void> => {
      if (!active || logoutInFlight) {
        return;
      }
      logoutInFlight = true;
      try {
        await auth.logout();
      } catch {
        logoutInFlight = false;
      }
    };

    const scheduleLogout = () => {
      if (!active) {
        return;
      }
      clearLogoutTimer();
      const delayMs = computeLogoutDelayMs();
      if (delayMs === null) {
        return;
      }
      logoutTimer = window.setTimeout(() => {
        const state = auth.getState();
        if (!state.isAuthenticated || !state.accessToken) {
          return;
        }
        if (typeof state.expiresAt === "number" && Number.isFinite(state.expiresAt)) {
          if (Date.now() < state.expiresAt) {
            scheduleLogout();
            return;
          }
        }
        void runLogout();
      }, delayMs);
    };

    const unsubscribe = auth.subscribe(() => {
      scheduleLogout();
    });

    const onWindowFocus = () => {
      scheduleLogout();
    };

    window.addEventListener("focus", onWindowFocus);
    scheduleLogout();

    return () => {
      active = false;
      clearLogoutTimer();
      unsubscribe();
      window.removeEventListener("focus", onWindowFocus);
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

  return null;
}
