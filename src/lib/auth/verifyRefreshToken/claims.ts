import type { JwtPayload } from "./types";

export function isAudienceAllowed(
  tokenAudience: JwtPayload["aud"],
  expectedAudiences: string[],
): boolean {
  if (expectedAudiences.length === 0) {
    return true;
  }

  const audiences = Array.isArray(tokenAudience)
    ? tokenAudience
    : typeof tokenAudience === "string"
      ? [tokenAudience]
      : [];

  return audiences.some((aud) => expectedAudiences.includes(aud));
}

function extractTokenClientIds(payload: JwtPayload): string[] {
  const ids = new Set<string>();

  const push = (value: unknown) => {
    if (typeof value !== "string") {
      return;
    }
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      ids.add(trimmed);
    }
  };

  push(payload.azp);
  push(payload.client_id);
  push(payload.clientId);
  push(payload.sub);
  if (typeof payload.sub === "string" && payload.sub.startsWith("service-account-")) {
    push(payload.sub.slice("service-account-".length));
  }

  return Array.from(ids);
}

export function isClientAllowed(payload: JwtPayload, expectedClients: string[]): boolean {
  if (expectedClients.length === 0) {
    return true;
  }

  const tokenClientIds = extractTokenClientIds(payload);
  return tokenClientIds.some((clientId) => expectedClients.includes(clientId));
}
