import {
  DEFAULT_JWKS_FETCH_MAX_ATTEMPTS,
  DEFAULT_JWKS_FETCH_RETRY_BASE_MS,
  DEFAULT_JWKS_STALE_MAX_AGE_MS,
  JWKS_CACHE_TTL_MS,
} from "./constants";
import type { CachedJwks, Jwk, JwksResponse, JwtHeader } from "./types";
import { parsePositiveInt, wait } from "./utils";

const jwksCache = new Map<string, CachedJwks>();

async function loadJwks(url: string, timeoutMs: number): Promise<Jwk[]> {
  const freshCached = jwksCache.get(url);
  if (freshCached && Date.now() < freshCached.expiresAt) {
    return freshCached.keys;
  }

  const maxAttempts = Math.min(
    10,
    parsePositiveInt(
      process.env.CACHE_REFRESH_AUTH_JWKS_FETCH_MAX_ATTEMPTS,
      DEFAULT_JWKS_FETCH_MAX_ATTEMPTS,
    ),
  );
  const retryBaseMs = Math.min(
    10000,
    parsePositiveInt(
      process.env.CACHE_REFRESH_AUTH_JWKS_FETCH_RETRY_BASE_MS,
      DEFAULT_JWKS_FETCH_RETRY_BASE_MS,
    ),
  );
  const staleMaxAgeMs = Math.min(
    7 * 24 * 60 * 60 * 1000,
    parsePositiveInt(
      process.env.CACHE_REFRESH_AUTH_JWKS_STALE_MAX_AGE_MS,
      DEFAULT_JWKS_STALE_MAX_AGE_MS,
    ),
  );

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    let response: Response;
    try {
      response = await fetch(url, { cache: "no-store", signal: controller.signal });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        lastError = new Error(`JWKS request timed out after ${timeoutMs}ms`);
      } else {
        lastError = error instanceof Error ? error : new Error(String(error));
      }
      if (attempt < maxAttempts) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
      }
      continue;
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      lastError = new Error(`JWKS request failed with HTTP ${response.status}`);
      if (attempt < maxAttempts) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
      }
      continue;
    }

    const payload = (await response.json()) as JwksResponse;
    const keys = payload.keys ?? [];
    if (keys.length === 0) {
      lastError = new Error("JWKS response contained no keys");
      if (attempt < maxAttempts) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
      }
      continue;
    }

    jwksCache.set(url, {
      keys,
      loadedAt: Date.now(),
      expiresAt: Date.now() + JWKS_CACHE_TTL_MS,
    });
    return keys;
  }

  const staleCached = jwksCache.get(url);
  if (
    staleCached &&
    staleMaxAgeMs > 0 &&
    Date.now() - staleCached.loadedAt <= staleMaxAgeMs
  ) {
    console.warn("[cache-refresh] using_stale_jwks_cache", {
      url,
      staleAgeMs: Date.now() - staleCached.loadedAt,
      staleMaxAgeMs,
      reason: lastError?.message ?? "Unknown JWKS error.",
    });
    return staleCached.keys;
  }

  throw lastError ?? new Error("Unable to load JWKS.");
}

export async function loadJwksFromCandidates(urls: string[], timeoutMs: number): Promise<Jwk[]> {
  const settled = await Promise.allSettled(
    urls.map(async (url) => ({ url, keys: await loadJwks(url, timeoutMs) })),
  );

  const successful = settled.filter(
    (entry): entry is PromiseFulfilledResult<{ url: string; keys: Jwk[] }> =>
      entry.status === "fulfilled",
  );
  if (successful.length > 0) {
    const mergedKeys = new Map<string, Jwk>();
    successful.forEach((entry) => {
      entry.value.keys.forEach((key, keyIndex) => {
        const fingerprint = [
          key.kid ?? "",
          key.kty ?? "",
          key.alg ?? "",
          key.use ?? "",
          key.n ?? "",
          key.e ?? "",
        ].join("|");
        const dedupeKey = fingerprint !== "|||||" ? fingerprint : `${entry.value.url}#${keyIndex}`;
        if (!mergedKeys.has(dedupeKey)) {
          mergedKeys.set(dedupeKey, key);
        }
      });
    });
    const merged = Array.from(mergedKeys.values());
    if (merged.length > 0) {
      return merged;
    }
  }

  const errors: string[] = [];
  settled.forEach((entry, index) => {
    if (entry.status !== "rejected") {
      return;
    }
    const url = urls[index] ?? "<unknown>";
    const reason = entry.reason;
    const message =
      reason instanceof Error ? reason.message : "Unknown JWKS fetch error.";
    errors.push(`${url}: ${message}`);
  });

  throw new Error(`JWKS validation failed for all configured URLs. ${errors.join(" | ")}`);
}

export function selectCandidateJwks(keys: Jwk[], header: JwtHeader): Jwk[] {
  if (header.kid) {
    return keys.filter((key) => key.kid === header.kid);
  }
  return keys;
}
