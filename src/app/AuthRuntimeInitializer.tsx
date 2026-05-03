"use client";

import { useEffect } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig } from "@lib/auth/types";

const AUTO_REFRESH_BEFORE_EXPIRY_MS = 60_000;
const AUTO_REFRESH_MAX_WAIT_MS = 14 * 60 * 1000;
const AUTO_REFRESH_MIN_WAIT_MS = 5_000;
const AUTO_LOGOUT_MIN_WAIT_MS = 250;

export default function AuthRuntimeInitializer({ config }: { config: AuthRuntimeConfig }) {
  useEffect(() => {
    const auth = ensureSuncoastAuth(config);
    void auth.refreshSession();

    let refreshTimer: number | null = null;
    let logoutTimer: number | null = null;
    let active = true;
    let refreshInFlight = false;
    let logoutInFlight = false;

    const clearRefreshTimer = () => {
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
        refreshTimer = null;
      }
    };

    const clearLogoutTimer = () => {
      if (logoutTimer !== null) {
        window.clearTimeout(logoutTimer);
        logoutTimer = null;
      }
    };

    const computeRefreshDelayMs = (): number | null => {
      const state = auth.getState();
      if (!state.isAuthenticated || !state.refreshToken) {
        return null;
      }

      if (typeof state.expiresAt === "number" && Number.isFinite(state.expiresAt)) {
        const untilRefresh = state.expiresAt - Date.now() - AUTO_REFRESH_BEFORE_EXPIRY_MS;
        return Math.max(
          AUTO_REFRESH_MIN_WAIT_MS,
          Math.min(AUTO_REFRESH_MAX_WAIT_MS, untilRefresh),
        );
      }

      return AUTO_REFRESH_MAX_WAIT_MS;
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

    const scheduleRefresh = () => {
      if (!active) {
        return;
      }
      clearRefreshTimer();
      const delayMs = computeRefreshDelayMs();
      if (delayMs === null) {
        return;
      }
      refreshTimer = window.setTimeout(() => {
        void runRefresh(true);
      }, delayMs);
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

    const runRefresh = async (force: boolean): Promise<boolean> => {
      if (!active || refreshInFlight) {
        return false;
      }
      refreshInFlight = true;
      try {
        return await auth.refreshSession(force);
      } finally {
        refreshInFlight = false;
        scheduleRefresh();
        scheduleLogout();
      }
    };

    const unsubscribe = auth.subscribe(() => {
      scheduleRefresh();
      scheduleLogout();
    });

    const onWindowFocus = () => {
      void runRefresh(false);
      scheduleLogout();
    };

    window.addEventListener("focus", onWindowFocus);
    scheduleRefresh();
    scheduleLogout();

    return () => {
      active = false;
      clearRefreshTimer();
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
    config.redirectUri,
    config.postLogoutRedirectUri,
  ]);

  return null;
}
