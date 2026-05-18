export type KeycloakRealm = "internal" | "external";

const DEFAULT_KEYCLOAK_REALM: KeycloakRealm = "external";
const DEFAULT_KEYCLOAK_HOST = "auth-origin.suncoast.systems";

export function normalizeKeycloakRealm(value: string | null | undefined): KeycloakRealm {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "internal") {
    return "internal";
  }
  if (normalized === "external") {
    return "external";
  }
  return DEFAULT_KEYCLOAK_REALM;
}

export function resolveKeycloakRealmFromEnv(): KeycloakRealm {
  return normalizeKeycloakRealm(process.env.KEYCLOAK_REALM);
}

export function keycloakOidcBasePathForRealm(realm: KeycloakRealm): string {
  return `/realms/${realm}/protocol/openid-connect`;
}

export function keycloakTokenUrlForRealm(realm: KeycloakRealm, host = DEFAULT_KEYCLOAK_HOST): string {
  return `https://${host}${keycloakOidcBasePathForRealm(realm)}/token`;
}

export function keycloakAccountUrlForRealm(realm: KeycloakRealm, host = DEFAULT_KEYCLOAK_HOST): string {
  return `https://${host}/realms/${realm}/account`;
}
