import { Buffer } from "node:buffer";

const BEARER_TOKEN_PATTERN = /^[A-Za-z0-9\-._~+/]+=*$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function asBearerToken(value: string | undefined): string | undefined {
  const token = value?.trim();
  return token && BEARER_TOKEN_PATTERN.test(token) ? token : undefined;
}

export function serializeSsrAccessTokenCookieValue(token: string): string {
  return token.trim();
}

export function deserializeSsrAccessTokenCookieValue(
  value: string | undefined,
): string | undefined {
  const cookieValue = value?.trim();
  if (!cookieValue) {
    return undefined;
  }

  if (JWT_PATTERN.test(cookieValue)) {
    return cookieValue;
  }

  // Cookies issued before the raw-token format wrapped the JWT in base64url.
  // Decode that format during rollout so an existing cookie remains usable until
  // the browser auth runtime replaces it or it expires.
  try {
    const legacyToken = Buffer.from(cookieValue, "base64url").toString("utf8").trim();
    if (JWT_PATTERN.test(legacyToken)) {
      return legacyToken;
    }
  } catch {
    // Fall through to raw opaque bearer-token handling.
  }

  return asBearerToken(cookieValue);
}
