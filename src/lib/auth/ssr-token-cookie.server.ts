import { Buffer } from "node:buffer";
import {
  SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES,
  SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE,
  SSR_ACCESS_TOKEN_MAX_LENGTH,
} from "./ssr-token-cookie";

const BEARER_TOKEN_PATTERN = /^[A-Za-z0-9\-._~+/]+=*$/;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function asBearerToken(value: string | undefined): string | undefined {
  const token = value?.trim();
  return token && BEARER_TOKEN_PATTERN.test(token) ? token : undefined;
}

export function serializeSsrAccessTokenCookieValues(token: string): string[] {
  const normalizedToken = asBearerToken(token);
  if (!normalizedToken || normalizedToken.length > SSR_ACCESS_TOKEN_MAX_LENGTH) {
    throw new Error("SSR access token is invalid or exceeds the supported length.");
  }
  const values = Array.from(
    { length: Math.ceil(normalizedToken.length / SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE) },
    (_, index) => normalizedToken.slice(
      index * SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE,
      (index + 1) * SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE,
    ),
  );
  if (values.length > SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES.length) {
    throw new Error("SSR access token requires more cookie chunks than are supported.");
  }
  return values;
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

export function deserializeSsrAccessTokenCookieValues(
  chunkValues: ReadonlyArray<string | undefined>,
  legacyValue?: string,
): string | undefined {
  const firstChunk = chunkValues[0]?.trim();
  if (!firstChunk) {
    return deserializeSsrAccessTokenCookieValue(legacyValue);
  }
  let encounteredMissingChunk = false;
  const chunks: string[] = [];
  for (const value of chunkValues) {
    const chunk = value?.trim() ?? "";
    if (!chunk) {
      encounteredMissingChunk = true;
      continue;
    }
    if (encounteredMissingChunk || chunk.length > SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE) {
      return undefined;
    }
    chunks.push(chunk);
  }
  const token = chunks.join("");
  return token.length <= SSR_ACCESS_TOKEN_MAX_LENGTH ? asBearerToken(token) : undefined;
}
