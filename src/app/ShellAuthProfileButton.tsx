"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import { keycloakAccountUrlForRealm } from "@lib/auth/keycloakRealm";
import type { AuthRuntimeConfig, AuthState } from "@lib/auth/types";
import {
  clearInteractiveLogoutMarker,
  markInteractiveLogout,
  resolvePostLogoutReturnUrl,
} from "@lib/auth/logoutIntent";
import type { WidgetDockPosition } from "./FloatingWidgetDock";
import { shouldShowProfilePreferences } from "./profilePreferences";
import { formatShellUiText, getBrowserLanguageTag, getShellUiText } from "./shellUiText";

const initialState: AuthState = {
  status: "idle",
  isAuthenticated: false,
  accessToken: "",
  idToken: "",
  refreshToken: "",
  expiresAt: null,
  profile: null,
  error: null,
};

const KEYCLOAK_ACCOUNT_HOST = "auth.suncoast.systems";
const DEFAULT_ACCOUNT_PROFILE_REFERRER = "auth-gateway-public";
const DEFAULT_ACCOUNT_PROFILE_REFERRER_URI_EXTERNAL = keycloakAccountUrlForRealm(
  "external",
  KEYCLOAK_ACCOUNT_HOST,
);
const DEFAULT_ACCOUNT_PROFILE_REFERRER_URI_INTERNAL = keycloakAccountUrlForRealm(
  "internal",
  KEYCLOAK_ACCOUNT_HOST,
);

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

function normalizeSiteTag(value: string | null | undefined): "internal" | "external" | "" {
  const normalized = (value ?? "").trim().toLowerCase();
  if (!normalized) {
    return "";
  }
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.includes("internal")) {
    return "internal";
  }
  if (tokens.includes("external")) {
    return "external";
  }
  return "";
}

function deriveKeycloakRealmAccountUrlFromOidcEndpoint(
  endpointUrl: string | undefined,
  realm: "internal" | "external",
): string {
  const source = (endpointUrl ?? "").trim();
  if (!source) {
    return "";
  }

  try {
    const parsed = new URL(source);
    const match = parsed.pathname.match(/^(.*\/realms\/)[^/]+\/protocol\/openid-connect(?:\/|$)/i);
    if (!match || !match[1]) {
      return "";
    }
    const realmPrefix = match[1].replace(/\/+$/, "");
    parsed.protocol = "https:";
    parsed.hostname = KEYCLOAK_ACCOUNT_HOST;
    parsed.port = "";
    parsed.pathname = `${realmPrefix}/${realm}/account`;
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function deriveKeycloakAccountUrlFromOidcEndpoint(endpointUrl: string | undefined): string {
  const source = (endpointUrl ?? "").trim();
  if (!source) {
    return "";
  }

  try {
    const parsed = new URL(source);
    const match = parsed.pathname.match(/^(.*\/realms\/[^/]+)\/protocol\/openid-connect(?:\/|$)/i);
    if (!match || !match[1]) {
      return "";
    }
    const realmPath = match[1].replace(/\/+$/, "");
    parsed.protocol = "https:";
    parsed.hostname = KEYCLOAK_ACCOUNT_HOST;
    parsed.port = "";
    parsed.pathname = `${realmPath}/account`;
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function appendAccountReferrerParams(
  accountUrl: string,
  referrer: string,
  referrerUri: string,
): string {
  const source = accountUrl.trim();
  if (!source) {
    return "";
  }
  try {
    const parsed = new URL(source);
    const normalizedReferrer = referrer.trim();
    const normalizedReferrerUri = referrerUri.trim();
    if (normalizedReferrer) {
      parsed.searchParams.set("referrer", normalizedReferrer);
    } else {
      parsed.searchParams.delete("referrer");
    }
    if (normalizedReferrerUri) {
      parsed.searchParams.set("referrer_uri", normalizedReferrerUri);
    } else {
      parsed.searchParams.delete("referrer_uri");
    }
    return parsed.toString();
  } catch {
    return source;
  }
}

function resolveCurrentPageHref(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return window.location.href.trim();
}

function displayName(state: AuthState): string {
  return (
    state.profile?.name ||
    state.profile?.preferredUsername ||
    state.profile?.email ||
    state.profile?.sub ||
    ""
  );
}

function profileSubtitle(state: AuthState): string {
  if (!state.profile) {
    return "";
  }
  if (state.profile?.email) {
    return state.profile.email;
  }
  return state.profile?.sub ?? "";
}

function readNextBuildId(): string {
  if (typeof window === "undefined") {
    return "";
  }

  const fromNextStaticUrl = (value: string): string => {
    const normalized = value.trim();
    if (!normalized) {
      return "";
    }
    const match = normalized.match(/\/_next\/static\/([^/]+)\//i);
    if (!match || !match[1]) {
      return "";
    }
    const candidate = match[1].trim();
    if (!candidate) {
      return "";
    }
    if (candidate === "chunks" || candidate === "css" || candidate === "media") {
      return "";
    }
    return candidate;
  };

  const nextData = (window as Window & { __NEXT_DATA__?: unknown }).__NEXT_DATA__;
  if (!nextData || typeof nextData !== "object") {
    const candidates = new Map<string, number>();

    const addCandidate = (value: string) => {
      const candidate = fromNextStaticUrl(value);
      if (!candidate) {
        return;
      }
      candidates.set(candidate, (candidates.get(candidate) ?? 0) + 1);
    };

    // Gather from loaded scripts/links.
    for (const script of Array.from(document.scripts)) {
      addCandidate(script.src || "");
    }
    for (const link of Array.from(document.querySelectorAll("link[href]"))) {
      addCandidate((link as HTMLLinkElement).href || "");
    }

    // Gather from performance resource entries when available.
    try {
      const entries = window.performance.getEntriesByType("resource");
      for (const entry of entries) {
        const name =
          entry && typeof (entry as PerformanceResourceTiming).name === "string"
            ? (entry as PerformanceResourceTiming).name
            : "";
        addCandidate(name);
      }
    } catch {
      // Ignore performance API availability issues.
    }

    let best = "";
    let bestScore = -1;
    for (const [candidate, score] of candidates.entries()) {
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    return best;
  }
  const buildId = (nextData as { buildId?: unknown }).buildId;
  return typeof buildId === "string" ? buildId.trim() : "";
}

function GuestIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="shell-auth-control__guest-icon"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
    >
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="12" cy="9" r="3.1" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M6.7 17.6a5.3 5.3 0 0 1 10.6 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SignedInFallbackIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="shell-auth-control__guest-icon"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
    >
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="12" cy="9" r="3.1" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M6.7 17.6a5.3 5.3 0 0 1 10.6 0"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="m9.2 12.8 1.7 1.7 3.9-3.9"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function ShellAuthProfileButton({
  config,
  position,
  siteTag,
  profilePreferencesEnabled = false,
  buildStamp,
  forceLoginForPageAccess = false,
}: {
  config: AuthRuntimeConfig;
  position: string | null | undefined;
  siteTag?: string;
  profilePreferencesEnabled?: boolean;
  buildStamp?: string;
  forceLoginForPageAccess?: boolean;
}) {
  const resolvedPosition = normalizePosition(position);
  const normalizedSiteTag = normalizeSiteTag(siteTag);
  const [state, setState] = useState<AuthState>(initialState);
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [localError, setLocalError] = useState("");
  const [languageTag, setLanguageTag] = useState("en");
  const [nextBuildId, setNextBuildId] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const uiText = useMemo(() => getShellUiText(languageTag), [languageTag]);
  const avatarUrl = state.profile?.avatarUrl || state.profile?.picture || "";
  const profileReferrer = (config.profileReferrer ?? "").trim() || DEFAULT_ACCOUNT_PROFILE_REFERRER;
  const profileReferrerUriExternal =
    (config.profileReferrerUriExternal ?? "").trim() || DEFAULT_ACCOUNT_PROFILE_REFERRER_URI_EXTERNAL;
  const profileReferrerUriInternal =
    (config.profileReferrerUriInternal ?? "").trim() || DEFAULT_ACCOUNT_PROFILE_REFERRER_URI_INTERNAL;
  const dynamicReferrerUri = resolveCurrentPageHref();
  const fallbackReferrerUri =
    normalizedSiteTag === "internal" ? profileReferrerUriInternal : profileReferrerUriExternal;
  const pageReferrerContext = {
    referrer: profileReferrer,
    referrerUri: dynamicReferrerUri || fallbackReferrerUri,
  };
  const externalAccountProfileBaseUrl = useMemo(() => {
    return (
      deriveKeycloakRealmAccountUrlFromOidcEndpoint(config.tokenUrl, "external") ||
      deriveKeycloakRealmAccountUrlFromOidcEndpoint(config.authorizationUrl, "external") ||
      deriveKeycloakRealmAccountUrlFromOidcEndpoint(config.userInfoUrl, "external") ||
      deriveKeycloakRealmAccountUrlFromOidcEndpoint(config.logoutUrl, "external") ||
      ""
    );
  }, [config.authorizationUrl, config.logoutUrl, config.tokenUrl, config.userInfoUrl]);
  const internalAccountProfileBaseUrl = useMemo(() => {
    return (
      deriveKeycloakRealmAccountUrlFromOidcEndpoint(config.tokenUrl, "internal") ||
      deriveKeycloakRealmAccountUrlFromOidcEndpoint(config.authorizationUrl, "internal") ||
      deriveKeycloakRealmAccountUrlFromOidcEndpoint(config.userInfoUrl, "internal") ||
      deriveKeycloakRealmAccountUrlFromOidcEndpoint(config.logoutUrl, "internal") ||
      ""
    );
  }, [config.authorizationUrl, config.logoutUrl, config.tokenUrl, config.userInfoUrl]);
  const currentRealmProfileBaseUrl = useMemo(() => {
    return (
      deriveKeycloakAccountUrlFromOidcEndpoint(config.tokenUrl) ||
      deriveKeycloakAccountUrlFromOidcEndpoint(config.authorizationUrl) ||
      deriveKeycloakAccountUrlFromOidcEndpoint(config.userInfoUrl) ||
      deriveKeycloakAccountUrlFromOidcEndpoint(config.logoutUrl) ||
      ""
    );
  }, [config.authorizationUrl, config.logoutUrl, config.tokenUrl, config.userInfoUrl]);
  const externalAccountProfileUrl = useMemo(
    () =>
      appendAccountReferrerParams(
        externalAccountProfileBaseUrl,
        pageReferrerContext.referrer,
        pageReferrerContext.referrerUri,
      ),
    [externalAccountProfileBaseUrl, pageReferrerContext.referrer, pageReferrerContext.referrerUri],
  );
  const internalAccountProfileUrl = useMemo(
    () =>
      appendAccountReferrerParams(
        internalAccountProfileBaseUrl,
        pageReferrerContext.referrer,
        pageReferrerContext.referrerUri,
      ),
    [internalAccountProfileBaseUrl, pageReferrerContext.referrer, pageReferrerContext.referrerUri],
  );
  const currentRealmProfileUrl = useMemo(() => {
    return appendAccountReferrerParams(
      currentRealmProfileBaseUrl,
      pageReferrerContext.referrer,
      pageReferrerContext.referrerUri,
    );
  }, [
    currentRealmProfileBaseUrl,
    pageReferrerContext.referrer,
    pageReferrerContext.referrerUri,
  ]);
  const accountProfileUrl = useMemo(() => {
    if (currentRealmProfileUrl) {
      return currentRealmProfileUrl;
    }
    if (normalizedSiteTag === "internal") {
      return internalAccountProfileUrl || externalAccountProfileUrl;
    }
    if (normalizedSiteTag === "external") {
      return externalAccountProfileUrl || internalAccountProfileUrl;
    }
    return externalAccountProfileUrl || internalAccountProfileUrl;
  }, [
    currentRealmProfileUrl,
    externalAccountProfileUrl,
    internalAccountProfileUrl,
    normalizedSiteTag,
  ]);
  const buttonLabel = state.isAuthenticated ? uiText.authProfileLabel : uiText.authGuestLabel;
  const showProfilePreferences = shouldShowProfilePreferences(
    state.isAuthenticated,
    profilePreferencesEnabled,
  );
  const activeError = state.error || localError;
  const normalizedBuildStamp = (buildStamp ?? "").trim();
  const effectiveBuildStamp = useMemo(() => {
    const normalizedLower = normalizedBuildStamp.toLowerCase();
    const hasConcreteStamp = normalizedBuildStamp && normalizedLower !== "dev";
    if (hasConcreteStamp && nextBuildId) {
      return `${normalizedBuildStamp} (${nextBuildId.slice(0, 12)})`;
    }
    if (hasConcreteStamp) {
      return normalizedBuildStamp;
    }
    if (nextBuildId) {
      return `dev (${nextBuildId.slice(0, 12)})`;
    }
    return normalizedBuildStamp;
  }, [normalizedBuildStamp, nextBuildId]);

  useEffect(() => {
    setLanguageTag(getBrowserLanguageTag());
  }, []);

  useEffect(() => {
    let active = true;
    let attempts = 0;
    const maxAttempts = 20;
    let timer: number | null = null;

    const refreshBuildId = () => {
      if (!active) {
        return;
      }
      const candidate = readNextBuildId();
      if (candidate) {
        setNextBuildId(candidate);
        return;
      }
      attempts += 1;
      if (attempts >= maxAttempts) {
        return;
      }
      timer = window.setTimeout(refreshBuildId, 500);
    };

    refreshBuildId();
    return () => {
      active = false;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  useEffect(() => {
    const auth = ensureSuncoastAuth(config);
    setState(auth.getState());
    const unsubscribe = auth.subscribe((nextState) => {
      setState(nextState);
      if (nextState.error) {
        setLocalError(nextState.error);
      } else {
        setLocalError("");
      }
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
    config.profileReferrer,
    config.profileReferrerUriExternal,
    config.profileReferrerUriInternal,
    config.redirectUri,
    config.postLogoutRedirectUri,
  ]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current) {
        return;
      }
      const target = event.target as Node | null;
      if (target && !containerRef.current.contains(target)) {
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

  const onSignIn = () => {
    setMenuOpen(false);
    setLocalError("");
    const auth = ensureSuncoastAuth(config);
    void auth
      .login({ returnTo: window.location.href })
      .catch((error) => setLocalError(error instanceof Error ? error.message : "Sign-in failed."));
  };

  const onSignOut = () => {
    setMenuOpen(false);
    setLocalError("");
    if (forceLoginForPageAccess) {
      markInteractiveLogout(resolvePostLogoutReturnUrl(config));
    }
    const auth = ensureSuncoastAuth(config);
    void auth
      .logout()
      .catch((error) => {
        if (forceLoginForPageAccess) {
          clearInteractiveLogoutMarker();
        }
        setLocalError(error instanceof Error ? error.message : "Sign-out failed.");
      });
  };

  const onOpenInternalPreferences = () => {
    setMenuOpen(false);
    window.dispatchEvent(
      new CustomEvent("suncoast:user-preferences:open", {
        detail: {
          source: "shell-auth-profile",
          siteTag: normalizedSiteTag,
        },
      }),
    );
  };

  const headingText = state.isAuthenticated
    ? formatShellUiText(uiText.authSignedInAs, {
        user: displayName(state) || uiText.authUnknownUser,
      })
    : uiText.authNotSignedIn;

  return (
    <div
      ref={containerRef}
      className="shell-auth-control"
      data-position={resolvedPosition}
      data-site-tag={normalizedSiteTag || undefined}
    >
      <button
        type="button"
        className="shell-auth-control__trigger"
        aria-label={buttonLabel}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((open) => !open)}
      >
        {state.isAuthenticated ? (
          avatarUrl && !avatarFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl}
              alt=""
              className="shell-auth-control__avatar"
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <SignedInFallbackIcon />
          )
        ) : (
          <GuestIcon />
        )}
      </button>

      {menuOpen ? (
        <div className="shell-auth-control__menu" role="menu" aria-label={uiText.authMenuLabel}>
          <p className="shell-auth-control__heading">{headingText}</p>
          {state.isAuthenticated ? (
            <>
              {profileSubtitle(state) ? (
                <p className="shell-auth-control__meta">{profileSubtitle(state)}</p>
              ) : null}
              {normalizedSiteTag ? (
                <p className="shell-auth-control__meta">{`Site tag: ${normalizedSiteTag}`}</p>
              ) : null}
              {accountProfileUrl ? (
                <a
                  href={accountProfileUrl}
                  className="shell-auth-control__menu-action"
                  role="menuitem"
                  data-profile-target-site={normalizedSiteTag || undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  {uiText.authProfile}
                </a>
              ) : null}
              {showProfilePreferences ? (
                <button
                  type="button"
                  className="shell-auth-control__menu-action"
                  role="menuitem"
                  onClick={onOpenInternalPreferences}
                >
                  {uiText.authPreferences}
                </button>
              ) : null}
              <button
                type="button"
                className="shell-auth-control__menu-action"
                role="menuitem"
                onClick={onSignOut}
              >
                {uiText.authSignOut}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="shell-auth-control__menu-action shell-auth-control__menu-action--primary"
              role="menuitem"
              onClick={onSignIn}
            >
              {state.status === "authenticating" ? uiText.authSigningIn : uiText.authSignIn}
            </button>
          )}
          {activeError ? <p className="shell-auth-control__error">{activeError}</p> : null}
          {effectiveBuildStamp ? (
            <p className="shell-auth-control__meta">{`Build ${effectiveBuildStamp}`}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
