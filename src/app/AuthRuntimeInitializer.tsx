"use client";

import { useEffect } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig } from "@lib/auth/types";

const AUTO_LOGOUT_MIN_WAIT_MS = 250;
const SHARED_AUTH_COOKIE_NAME = "suncoast_auth_present";
const SSO_BOOTSTRAP_ATTEMPT_KEY = "suncoast.auth.sso_bootstrap_attempted";
const KEYCLOAK_AUTH_HOST = "auth.suncoast.systems";

function readCookieValue(name: string): string {
  if (typeof document === "undefined") {
    return "";
  }
  const cookies = document.cookie ? document.cookie.split(";") : [];
  for (const entry of cookies) {
    const [rawKey, ...rawValueParts] = entry.split("=");
    if (!rawKey) {
      continue;
    }
    if (rawKey.trim() !== name) {
      continue;
    }
    return rawValueParts.join("=").trim();
  }
  return "";
}

function hasSharedAuthHintCookie(): boolean {
  return readCookieValue(SHARED_AUTH_COOKIE_NAME) === "1";
}

function hasAuthHostReferrer(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const source = document.referrer.trim();
  if (!source) {
    return false;
  }
  try {
    return new URL(source).hostname.toLowerCase() === KEYCLOAK_AUTH_HOST;
  } catch {
    return false;
  }
}

function hasAttemptedSsoBootstrap(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.sessionStorage.getItem(SSO_BOOTSTRAP_ATTEMPT_KEY) === "1";
  } catch {
    return false;
  }
}

function markSsoBootstrapAttempted(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.setItem(SSO_BOOTSTRAP_ATTEMPT_KEY, "1");
  } catch {
    // Ignore storage failures.
  }
}

export default function AuthRuntimeInitializer({ config }: { config: AuthRuntimeConfig }) {
  useEffect(() => {
    const auth = ensureSuncoastAuth(config);

    let logoutTimer: number | null = null;
    let active = true;
    let logoutInFlight = false;
    let localLogoutInFlight = false;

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

    const runLocalLogout = async (): Promise<void> => {
      if (!active || localLogoutInFlight) {
        return;
      }
      localLogoutInFlight = true;
      try {
        await auth.logout({ localOnly: true });
      } catch {
        // Ignore local logout failures; next focus/refresh will retry.
      } finally {
        localLogoutInFlight = false;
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

    const maybeSyncLocalSignOutFromSharedCookie = () => {
      const state = auth.getState();
      if (!state.isAuthenticated || !state.accessToken) {
        return;
      }
      if (hasSharedAuthHintCookie()) {
        return;
      }
      void runLocalLogout();
    };

    const maybeBootstrapSignInFromSharedSso = () => {
      if (!active || !config.enabled) {
        return;
      }
      const state = auth.getState();
      if (state.isAuthenticated || state.status === "authenticating") {
        return;
      }
      if (hasAttemptedSsoBootstrap()) {
        return;
      }
      if (!hasSharedAuthHintCookie() && !hasAuthHostReferrer()) {
        return;
      }

      markSsoBootstrapAttempted();
      void auth.login({ returnTo: window.location.href }).catch(() => {
        // Keep attempt marker set so a failing login bootstrap does not loop.
      });
    };

    const unsubscribe = auth.subscribe(() => {
      scheduleLogout();
      maybeSyncLocalSignOutFromSharedCookie();
    });

    const onWindowFocus = () => {
      scheduleLogout();
      maybeSyncLocalSignOutFromSharedCookie();
      maybeBootstrapSignInFromSharedSso();
    };

    window.addEventListener("focus", onWindowFocus);
    scheduleLogout();
    maybeSyncLocalSignOutFromSharedCookie();
    maybeBootstrapSignInFromSharedSso();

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
