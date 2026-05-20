import type { AuthRuntimeConfig } from "./types";
import {
  keycloakAccountUrlForRealm,
  keycloakOidcBasePathForRealm,
  resolveKeycloakRealmFromEnv,
} from "./keycloakRealm";

const DEFAULT_SCOPE = "openid profile email";
const DEFAULT_GATEWAY_URL_EXTERNAL = "https://login.suncoast.systems";
const DEFAULT_GATEWAY_URL_INTERNAL = "https://login-internal.suncoast.systems";
const DEFAULT_GATEWAY_APP_SLUG = "shell";
const DEFAULT_GATEWAY_OIDC_CLIENT_ID = "auth-gateway-public";
const DEFAULT_GATEWAY_CODE_PARAM = "gateway_code";
const DEFAULT_GATEWAY_START_PATH = "/start";
const DEFAULT_GATEWAY_EXCHANGE_PATH = "/v1/auth/exchange";
const DEFAULT_BROWSER_AUTH_HOST = "auth.suncoast.systems";
const CANONICAL_KEYCLOAK_REALM = resolveKeycloakRealmFromEnv();
const DEFAULT_GATEWAY_URL =
  CANONICAL_KEYCLOAK_REALM === "internal" ? DEFAULT_GATEWAY_URL_INTERNAL : DEFAULT_GATEWAY_URL_EXTERNAL;
const CANONICAL_AUTH_HOST = normalizeAuthHost(process.env.APP_AUTH_BROWSER_HOST) ?? DEFAULT_BROWSER_AUTH_HOST;
const CANONICAL_AUTH_BASE_PATH = keycloakOidcBasePathForRealm(CANONICAL_KEYCLOAK_REALM);
const CANONICAL_TOKEN_URL = `https://${CANONICAL_AUTH_HOST}${CANONICAL_AUTH_BASE_PATH}/token`;
const CANONICAL_AUTHORIZATION_URL = `https://${CANONICAL_AUTH_HOST}${CANONICAL_AUTH_BASE_PATH}/auth`;
const CANONICAL_USERINFO_URL = `https://${CANONICAL_AUTH_HOST}${CANONICAL_AUTH_BASE_PATH}/userinfo`;
const CANONICAL_LOGOUT_URL = `https://${CANONICAL_AUTH_HOST}${CANONICAL_AUTH_BASE_PATH}/logout`;
const DEFAULT_ACCOUNT_PROFILE_REFERRER = "auth-gateway-public";
const DEFAULT_ACCOUNT_PROFILE_REFERRER_URI_EXTERNAL = keycloakAccountUrlForRealm("external", CANONICAL_AUTH_HOST);
const DEFAULT_ACCOUNT_PROFILE_REFERRER_URI_INTERNAL = keycloakAccountUrlForRealm("internal", CANONICAL_AUTH_HOST);

function asNonEmptyString(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function normalizeAuthHost(value: string | undefined): string | undefined {
  const source = asNonEmptyString(value);
  if (!source) {
    return undefined;
  }
  const withoutProtocol = source.replace(/^https?:\/\//i, "");
  const candidate = withoutProtocol.split("/")[0]?.trim().toLowerCase() ?? "";
  return candidate || undefined;
}

function asBoolean(value: string | undefined, fallback: boolean): boolean {
  if (!value) {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function deriveOidcEndpointFromTokenUrl(tokenUrl: string | undefined, endpoint: string): string | undefined {
  const source = asNonEmptyString(tokenUrl);
  if (!source) {
    return undefined;
  }

  const keycloakSuffix = "/protocol/openid-connect/token";
  if (source.endsWith(keycloakSuffix)) {
    return `${source.slice(0, -keycloakSuffix.length)}/protocol/openid-connect/${endpoint}`;
  }
  if (source.endsWith("/token")) {
    return `${source.slice(0, -"/token".length)}/${endpoint}`;
  }
  return undefined;
}

function forceCanonicalAuthHost(url: string | undefined): string | undefined {
  const source = asNonEmptyString(url);
  if (!source) {
    return undefined;
  }

  try {
    const parsed = new URL(source);
    parsed.protocol = "https:";
    parsed.hostname = CANONICAL_AUTH_HOST;
    parsed.port = "";
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function resolveAuthRuntimeConfig(): AuthRuntimeConfig {
  const gatewayUrl = asNonEmptyString(process.env.APP_AUTH_GATEWAY_URL) ?? DEFAULT_GATEWAY_URL;
  const gatewayAppSlug = asNonEmptyString(process.env.APP_AUTH_APP_SLUG) ?? DEFAULT_GATEWAY_APP_SLUG;
  const gatewayCodeParam = asNonEmptyString(process.env.APP_AUTH_CODE_PARAM) ?? DEFAULT_GATEWAY_CODE_PARAM;
  const gatewayStartPath = asNonEmptyString(process.env.APP_AUTH_START_PATH) ?? DEFAULT_GATEWAY_START_PATH;
  const gatewayExchangePath =
    asNonEmptyString(process.env.APP_AUTH_EXCHANGE_PATH) ?? DEFAULT_GATEWAY_EXCHANGE_PATH;
  const explicitAuthClientId = asNonEmptyString(process.env.APP_AUTH_CLIENT_ID);
  const isGatewayConfigured = Boolean(gatewayUrl && gatewayAppSlug);
  const clientId =
    explicitAuthClientId ??
    (isGatewayConfigured
      ? DEFAULT_GATEWAY_OIDC_CLIENT_ID
      : asNonEmptyString(process.env.DIRECTUS_CLIENT_ID) ?? "");
  const tokenUrl =
    forceCanonicalAuthHost(
      asNonEmptyString(process.env.APP_AUTH_TOKEN_URL) ??
      asNonEmptyString(process.env.DIRECTUS_AUTH_TOKEN_URL),
    ) ?? CANONICAL_TOKEN_URL;
  const derivedAuthorizationUrl = deriveOidcEndpointFromTokenUrl(tokenUrl, "auth");
  const derivedUserInfoUrl = deriveOidcEndpointFromTokenUrl(tokenUrl, "userinfo");
  const derivedLogoutUrl = deriveOidcEndpointFromTokenUrl(tokenUrl, "logout");
  const authorizationUrl =
    forceCanonicalAuthHost(
      asNonEmptyString(process.env.APP_AUTH_AUTHORIZATION_URL) ?? derivedAuthorizationUrl,
    ) ?? CANONICAL_AUTHORIZATION_URL;
  const userInfoUrl =
    forceCanonicalAuthHost(
      asNonEmptyString(process.env.APP_AUTH_USERINFO_URL) ??
      derivedUserInfoUrl,
    ) ?? CANONICAL_USERINFO_URL;
  const logoutUrl =
    forceCanonicalAuthHost(asNonEmptyString(process.env.APP_AUTH_LOGOUT_URL) ?? derivedLogoutUrl) ??
    CANONICAL_LOGOUT_URL;
  const scope = asNonEmptyString(process.env.APP_AUTH_SCOPE) ?? DEFAULT_SCOPE;
  const audience = asNonEmptyString(process.env.APP_AUTH_AUDIENCE);
  const profileReferrer =
    asNonEmptyString(process.env.APP_AUTH_ACCOUNT_REFERRER) ?? DEFAULT_ACCOUNT_PROFILE_REFERRER;
  const profileReferrerUriExternal =
    asNonEmptyString(process.env.APP_AUTH_ACCOUNT_REFERRER_URI_EXTERNAL) ??
    DEFAULT_ACCOUNT_PROFILE_REFERRER_URI_EXTERNAL;
  const profileReferrerUriInternal =
    asNonEmptyString(process.env.APP_AUTH_ACCOUNT_REFERRER_URI_INTERNAL) ??
    DEFAULT_ACCOUNT_PROFILE_REFERRER_URI_INTERNAL;
  const redirectUri = asNonEmptyString(process.env.APP_AUTH_REDIRECT_URI);
  const postLogoutRedirectUri = asNonEmptyString(process.env.APP_AUTH_POST_LOGOUT_REDIRECT_URI);

  const defaultEnabled = Boolean(
    (gatewayUrl && gatewayAppSlug) || (clientId && authorizationUrl && tokenUrl),
  );
  const enabled = asBoolean(process.env.APP_AUTH_ENABLED, defaultEnabled);

  return {
    enabled,
    clientId,
    scope,
    ...(gatewayUrl ? { gatewayUrl } : {}),
    ...(gatewayAppSlug ? { gatewayAppSlug } : {}),
    ...(gatewayCodeParam ? { gatewayCodeParam } : {}),
    ...(gatewayStartPath ? { gatewayStartPath } : {}),
    ...(gatewayExchangePath ? { gatewayExchangePath } : {}),
    ...(audience ? { audience } : {}),
    ...(authorizationUrl ? { authorizationUrl } : {}),
    ...(tokenUrl ? { tokenUrl } : {}),
    ...(userInfoUrl ? { userInfoUrl } : {}),
    ...(logoutUrl ? { logoutUrl } : {}),
    ...(profileReferrer ? { profileReferrer } : {}),
    ...(profileReferrerUriExternal ? { profileReferrerUriExternal } : {}),
    ...(profileReferrerUriInternal ? { profileReferrerUriInternal } : {}),
    ...(redirectUri ? { redirectUri } : {}),
    ...(postLogoutRedirectUri ? { postLogoutRedirectUri } : {}),
  };
}
