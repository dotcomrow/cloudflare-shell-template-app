type JwtHeader = {
  alg?: string;
  kid?: string;
  typ?: string;
};

type JwtPayload = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  iat?: number;
  sub?: string;
  azp?: string;
  client_id?: string;
  clientId?: string;
  [key: string]: unknown;
};

type Jwk = {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
};

type JwksResponse = {
  keys?: Jwk[];
};

type VerificationResult =
  | { ok: true; payload: JwtPayload }
  | { ok: false; error: string };

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_JWKS_TIMEOUT_MS = 12000;
const DEFAULT_JWKS_FETCH_MAX_ATTEMPTS = 3;
const DEFAULT_JWKS_FETCH_RETRY_BASE_MS = 400;
const DEFAULT_JWKS_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type CachedJwks = {
  loadedAt: number;
  expiresAt: number;
  keys: Jwk[];
};

const jwksCache = new Map<string, CachedJwks>();

function normalizeBase64Url(value: string): string {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (base64.length % 4)) % 4;
  return `${base64}${"=".repeat(padding)}`;
}

function decodeBase64Url(value: string): string {
  return atob(normalizeBase64Url(value));
}

function decodeJwtPart<T>(value: string): T {
  const json = decodeBase64Url(value);
  return JSON.parse(json) as T;
}

function toBytes(value: string): Uint8Array {
  const binary = decodeBase64Url(value);
  const output = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    output[i] = binary.charCodeAt(i);
  }
  return output;
}

function parseCsvValues(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.floor(value);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeIssuer(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    parsed.search = "";
    parsed.hash = "";
    const normalizedPath = parsed.pathname.replace(/\/+$/, "");
    parsed.pathname = normalizedPath || "/";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

function normalizeUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

function deriveIssuerFromTokenUrl(rawTokenUrl: string | undefined): string | null {
  if (!rawTokenUrl) {
    return null;
  }

  const tokenUrl = rawTokenUrl.trim();
  if (!tokenUrl) {
    return null;
  }

  try {
    const parsed = new URL(tokenUrl);
    const marker = "/protocol/openid-connect/token";
    const markerIndex = parsed.pathname.indexOf(marker);
    if (markerIndex === -1) {
      return null;
    }

    parsed.pathname = parsed.pathname.slice(0, markerIndex);
    parsed.search = "";
    parsed.hash = "";
    return normalizeIssuer(parsed.toString());
  } catch {
    return null;
  }
}

function deriveJwksUrlFromTokenUrl(rawTokenUrl: string | undefined): string | null {
  if (!rawTokenUrl) {
    return null;
  }

  const tokenUrl = rawTokenUrl.trim();
  if (!tokenUrl) {
    return null;
  }

  try {
    const parsed = new URL(tokenUrl);
    if (!parsed.pathname.endsWith("/token")) {
      return null;
    }

    parsed.pathname = parsed.pathname.slice(0, -"/token".length) + "/certs";
    parsed.search = "";
    parsed.hash = "";
    return normalizeUrl(parsed.toString());
  } catch {
    return null;
  }
}

function toJwksUrlFromIssuer(issuer: string): string | null {
  const normalizedIssuer = normalizeIssuer(issuer);
  if (!normalizedIssuer) {
    return null;
  }

  return normalizeUrl(`${normalizedIssuer}/protocol/openid-connect/certs`);
}

function issuerMatches(actualIssuer: string | undefined, expectedIssuer: string): boolean {
  if (!actualIssuer) {
    return false;
  }

  const normalizedActual = normalizeIssuer(actualIssuer);
  if (!normalizedActual) {
    return false;
  }
  if (normalizedActual === expectedIssuer) {
    return true;
  }

  try {
    const actual = new URL(normalizedActual);
    const expected = new URL(expectedIssuer);
    // Allow host aliasing if both issuers point at the same realm path.
    return actual.pathname === expected.pathname;
  } catch {
    return false;
  }
}

function resolveExpectedIssuers(): string[] {
  const issuers = new Set<string>();
  parseCsvValues(process.env.CACHE_REFRESH_AUTH_ISSUER)
    .map(normalizeIssuer)
    .filter((value): value is string => Boolean(value))
    .forEach((value) => issuers.add(value));

  const derivedIssuer = deriveIssuerFromTokenUrl(process.env.DIRECTUS_AUTH_TOKEN_URL);
  if (derivedIssuer) {
    issuers.add(derivedIssuer);
  }

  return Array.from(issuers);
}

function resolveJwksUrls(expectedIssuers: string[]): string[] {
  const urls = new Set<string>();

  parseCsvValues(process.env.CACHE_REFRESH_AUTH_JWKS_URL)
    .map(normalizeUrl)
    .filter((value): value is string => Boolean(value))
    .forEach((value) => urls.add(value));

  expectedIssuers
    .map(toJwksUrlFromIssuer)
    .filter((value): value is string => Boolean(value))
    .forEach((value) => urls.add(value));

  const derivedFromToken = deriveJwksUrlFromTokenUrl(process.env.DIRECTUS_AUTH_TOKEN_URL);
  if (derivedFromToken) {
    urls.add(derivedFromToken);
  }

  return Array.from(urls);
}

function appendJwksUrl(
  urls: string[],
  candidate: string | null,
): string[] {
  if (!candidate) {
    return urls;
  }

  if (urls.includes(candidate)) {
    return urls;
  }

  return [...urls, candidate];
}

function isAudienceAllowed(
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

function isClientAllowed(payload: JwtPayload, expectedClients: string[]): boolean {
  if (expectedClients.length === 0) {
    return true;
  }

  const tokenClientIds = extractTokenClientIds(payload);
  return tokenClientIds.some((clientId) => expectedClients.includes(clientId));
}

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

async function loadJwksFromCandidates(urls: string[], timeoutMs: number): Promise<Jwk[]> {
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

function selectCandidateJwks(keys: Jwk[], header: JwtHeader): Jwk[] {
  if (header.kid) {
    return keys.filter((key) => key.kid === header.kid);
  }
  return keys;
}

async function verifySignature(
  tokenSigningInput: string,
  signature: Uint8Array,
  jwk: Jwk,
  alg: string,
): Promise<boolean> {
  if (alg !== "RS256") {
    return false;
  }

  if (jwk.kty !== "RSA" || !jwk.n || !jwk.e) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "jwk",
    jwk as JsonWebKey,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );

  const signatureBytes = new Uint8Array(signature);
  const messageBytes = new TextEncoder().encode(tokenSigningInput);

  return crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    signatureBytes,
    messageBytes,
  );
}

export async function verifyRefreshBearerToken(
  token: string,
): Promise<VerificationResult> {
  const expectedIssuers = resolveExpectedIssuers();
  const expectedAudiences = parseCsvValues(
    process.env.CACHE_REFRESH_AUTH_AUDIENCE,
  );
  const expectedClients = parseCsvValues(
    process.env.CACHE_REFRESH_AUTH_ALLOWED_CLIENTS,
  );
  const jwksTimeoutMs = parsePositiveInt(
    process.env.CACHE_REFRESH_AUTH_JWKS_TIMEOUT_MS,
    DEFAULT_JWKS_TIMEOUT_MS,
  );

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, error: "Token format is invalid." };
  }

  const [headerPart, payloadPart, signaturePart] = parts;

  let header: JwtHeader;
  let payload: JwtPayload;
  try {
    header = decodeJwtPart<JwtHeader>(headerPart);
    payload = decodeJwtPart<JwtPayload>(payloadPart);
  } catch {
    return { ok: false, error: "Token is not valid JSON." };
  }

  if (!header.alg || header.alg !== "RS256") {
    return { ok: false, error: "Unsupported token algorithm." };
  }

  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= now) {
    return { ok: false, error: "Token has expired." };
  }
  if (payload.nbf && payload.nbf > now) {
    return { ok: false, error: "Token is not active yet." };
  }
  if (
    expectedIssuers.length > 0 &&
    !expectedIssuers.some((issuer) => issuerMatches(payload.iss, issuer))
  ) {
    return { ok: false, error: "Token issuer is invalid." };
  }
  if (!isAudienceAllowed(payload.aud, expectedAudiences)) {
    return { ok: false, error: "Token audience is invalid." };
  }
  if (!isClientAllowed(payload, expectedClients)) {
    return { ok: false, error: "Token client is not allowed." };
  }

  let jwksUrls = resolveJwksUrls(expectedIssuers);
  jwksUrls = appendJwksUrl(jwksUrls, toJwksUrlFromIssuer(payload.iss ?? ""));
  if (jwksUrls.length === 0) {
    return { ok: false, error: "No JWKS URL is configured for token verification." };
  }

  let keys: Jwk[];
  try {
    keys = await loadJwksFromCandidates(jwksUrls, jwksTimeoutMs);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to load JWKS.",
    };
  }

  const candidateKeys = selectCandidateJwks(keys, header);
  if (candidateKeys.length === 0) {
    return { ok: false, error: "No matching JWKS key found." };
  }

  const signature = toBytes(signaturePart);
  const tokenSigningInput = `${headerPart}.${payloadPart}`;

  for (const key of candidateKeys) {
    const valid = await verifySignature(
      tokenSigningInput,
      signature,
      key,
      header.alg,
    );
    if (valid) {
      return { ok: true, payload };
    }
  }

  if (header.kid && keys.length > candidateKeys.length) {
    for (const key of keys) {
      const valid = await verifySignature(
        tokenSigningInput,
        signature,
        key,
        header.alg,
      );
      if (valid) {
        return { ok: true, payload };
      }
    }
  }

  return { ok: false, error: "Token signature verification failed." };
}
