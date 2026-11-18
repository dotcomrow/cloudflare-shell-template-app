"use client";

import { useEffect, useRef } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthRuntimeConfig } from "@lib/auth/types";
import { hasInteractiveLogoutMarker } from "@lib/auth/logoutIntent";
import {
  SSR_ACCESS_TOKEN_SYNC_ENDPOINT,
  SSR_ACCESS_TOKEN_SYNC_HEADER,
} from "@lib/auth/ssr-token-cookie";
import {
  createClientLogger,
  summarizeAuthConfigForLog,
  summarizeAuthStateForLog,
  summarizeUrlForLog,
} from "@lib/cms/logging";

const AUTO_LOGOUT_MIN_WAIT_MS = 250;
const SHARED_AUTH_COOKIE_NAME = "suncoast_auth_present";
const SSO_BOOTSTRAP_ATTEMPT_KEY = "suncoast.auth.sso_bootstrap_attempted";
const KEYCLOAK_AUTH_HOSTS = new Set(["auth.suncoast.systems", "auth-origin.suncoast.systems"]);
const DEFAULT_GATEWAY_CODE_PARAM = "gateway_code";
const log = createClientLogger("auth-runtime-initializer");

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
    return KEYCLOAK_AUTH_HOSTS.has(new URL(source).hostname.toLowerCase());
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

function hasInlineAuthCallbackParams(config: AuthRuntimeConfig): boolean {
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

export default function AuthRuntimeInitializer({
  allowSsoBootstrap = false,
  config,
}: {
  allowSsoBootstrap?: boolean;
  config: AuthRuntimeConfig;
}) {
  const interactiveLogoutAtMountRef = useRef(
    typeof window !== "undefined" && hasInteractiveLogoutMarker(window.location.href),
  );

  useEffect(() => {
    const auth = ensureSuncoastAuth(config);
    log.info("initializer_started", {
      config: summarizeAuthConfigForLog(config as unknown as Record<string, unknown>),
      state: summarizeAuthStateForLog(auth.getState() as unknown as Record<string, unknown>),
    });

    let logoutTimer: number | null = null;
    let active = true;
    let logoutInFlight = false;
    let localLogoutInFlight = false;
    let callbackInFlight = false;
    let callbackHandled = false;
    let lastSsrToken: string | null = null;

    const syncServerRenderToken = (accessToken: string | undefined) => {
      const normalizedToken = accessToken?.trim() ?? "";
      if (lastSsrToken === normalizedToken) {
        return;
      }
      lastSsrToken = normalizedToken;
      void fetch(SSR_ACCESS_TOKEN_SYNC_ENDPOINT, {
        method: normalizedToken ? "POST" : "DELETE",
        credentials: "same-origin",
        cache: "no-store",
        keepalive: true,
        headers: {
          [SSR_ACCESS_TOKEN_SYNC_HEADER]: "1",
          ...(normalizedToken ? { authorization: `Bearer ${normalizedToken}` } : {}),
        },
      }).then((response) => {
        if (!response.ok) {
          lastSsrToken = null;
          log.warn("ssr_token_sync_failed", { status: response.status });
        }
      }).catch(() => {
        lastSsrToken = null;
        log.warn("ssr_token_sync_failed");
      });
    };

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
      log.info("auto_logout_start");
      try {
        await auth.logout();
      } catch {
        log.error("auto_logout_failed");
        logoutInFlight = false;
      }
    };

    const runLocalLogout = async (): Promise<void> => {
      if (!active || localLogoutInFlight) {
        return;
      }
      localLogoutInFlight = true;
      log.info("local_logout_start");
      try {
        await auth.logout({ localOnly: true });
      } catch {
        // Ignore local logout failures; next focus/refresh will retry.
        log.warn("local_logout_failed");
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
      log.debug("auto_logout_scheduled", { delayMs });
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
      log.info("shared_cookie_signout_sync_triggered");
      void runLocalLogout();
    };

    const maybeBootstrapSignInFromSharedSso = () => {
      if (!active || !config.enabled || !allowSsoBootstrap) {
        return;
      }
      if (interactiveLogoutAtMountRef.current) {
        log.info("sso_bootstrap_suppressed_after_interactive_logout");
        return;
      }
      if (callbackInFlight || callbackHandled || hasInlineAuthCallbackParams(config)) {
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
      log.info("sso_bootstrap_login_triggered", {
        hasSharedAuthHintCookie: hasSharedAuthHintCookie(),
        hasAuthHostReferrer: hasAuthHostReferrer(),
        returnTo: summarizeUrlForLog(window.location.href),
      });
      void auth.login({ returnTo: window.location.href }).catch(() => {
        // Keep attempt marker set so a failing login bootstrap does not loop.
        log.warn("sso_bootstrap_login_failed");
      });
    };

    const maybeHandleInlineAuthCallback = () => {
      if (!active || callbackInFlight || callbackHandled) {
        return;
      }
      if (!hasInlineAuthCallbackParams(config)) {
        return;
      }

      callbackInFlight = true;
      log.info("inline_callback_handling_started", {
        callbackUrl: summarizeUrlForLog(window.location.href),
      });
      void auth
        .handleRedirectCallback(window.location.href)
        .then((result) => {
          callbackHandled = true;
          if (!active || !result.ok) {
            log.warn("inline_callback_handling_failed", {
              ok: result.ok,
              error: result.error,
            });
            return;
          }
          log.info("inline_callback_handling_succeeded", {
            returnTo: summarizeUrlForLog(result.returnTo),
          });
          window.location.replace(result.returnTo || "/");
        })
        .catch(() => {
          callbackHandled = true;
          log.error("inline_callback_handling_exception");
        })
        .finally(() => {
          callbackInFlight = false;
        });
    };

    const unsubscribe = auth.subscribe(() => {
      const state = auth.getState();
      log.debug("auth_state_changed", {
        state: summarizeAuthStateForLog(state as unknown as Record<string, unknown>),
      });
      syncServerRenderToken(state.accessToken);
      scheduleLogout();
      maybeSyncLocalSignOutFromSharedCookie();
    });

    const onWindowFocus = () => {
      log.debug("window_focus_sync");
      maybeHandleInlineAuthCallback();
      scheduleLogout();
      maybeSyncLocalSignOutFromSharedCookie();
      maybeBootstrapSignInFromSharedSso();
    };

    window.addEventListener("focus", onWindowFocus);
    syncServerRenderToken(auth.getState().accessToken);
    maybeHandleInlineAuthCallback();
    scheduleLogout();
    maybeSyncLocalSignOutFromSharedCookie();
    maybeBootstrapSignInFromSharedSso();

    return () => {
      active = false;
      clearLogoutTimer();
      unsubscribe();
      window.removeEventListener("focus", onWindowFocus);
      log.info("initializer_stopped");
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
    allowSsoBootstrap,
  ]);

  return null;
}
