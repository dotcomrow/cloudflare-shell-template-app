function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function fromBase64Url(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (normalized.length % 4)) % 4;
  return atob(`${normalized}${"=".repeat(padding)}`);
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) {
      return {};
    }
    const payloadPart = parts[1];
    if (!payloadPart) {
      return {};
    }
    const decoded = fromBase64Url(payloadPart);
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

function collectRoleStrings(value: unknown, sink: Set<string>): void {
  if (!Array.isArray(value)) {
    return;
  }
  for (const entry of value) {
    const role = asNonEmptyString(entry);
    if (!role) {
      continue;
    }
    sink.add(role.toLowerCase());
  }
}

function collectRolesFromPayload(payload: Record<string, unknown>, sink: Set<string>): void {
  collectRoleStrings(payload.roles, sink);

  const realmAccess = payload.realm_access;
  if (realmAccess && typeof realmAccess === "object" && !Array.isArray(realmAccess)) {
    collectRoleStrings((realmAccess as Record<string, unknown>).roles, sink);
  }

  const resourceAccess = payload.resource_access;
  if (resourceAccess && typeof resourceAccess === "object" && !Array.isArray(resourceAccess)) {
    const resources = resourceAccess as Record<string, unknown>;
    for (const resourceValue of Object.values(resources)) {
      if (!resourceValue || typeof resourceValue !== "object" || Array.isArray(resourceValue)) {
        continue;
      }
      collectRoleStrings((resourceValue as Record<string, unknown>).roles, sink);
    }
  }
}

export function extractRolesFromTokens(accessToken: string, idToken: string): Set<string> {
  const roles = new Set<string>();
  if (accessToken) {
    collectRolesFromPayload(decodeJwtPayload(accessToken), roles);
  }
  if (idToken) {
    collectRolesFromPayload(decodeJwtPayload(idToken), roles);
  }
  return roles;
}

export function hasRequiredRole(
  requiredRole: string | undefined,
  accessToken: string,
  idToken: string,
): boolean {
  const normalizedRequiredRole = asNonEmptyString(requiredRole)?.toLowerCase();
  if (!normalizedRequiredRole) {
    return true;
  }

  const normalizedAccessToken = asNonEmptyString(accessToken);
  if (normalizedAccessToken) {
    const rolesFromAccessToken = extractRolesFromTokens(normalizedAccessToken, "");
    return rolesFromAccessToken.has(normalizedRequiredRole);
  }

  const rolesFromIdToken = extractRolesFromTokens("", idToken);
  return rolesFromIdToken.has(normalizedRequiredRole);
}
