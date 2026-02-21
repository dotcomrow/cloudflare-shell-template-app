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
const DEFAULT_JWKS_TIMEOUT_MS = 5000;

let jwksCache: { expiresAt: number; keys: Jwk[] } | null = null;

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
  if (jwksCache && Date.now() < jwksCache.expiresAt) {
    return jwksCache.keys;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`JWKS request timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new Error(`JWKS request failed with HTTP ${response.status}`);
  }

  const payload = (await response.json()) as JwksResponse;
  const keys = payload.keys ?? [];
  if (keys.length === 0) {
    throw new Error("JWKS response contained no keys");
  }

  jwksCache = {
    keys,
    expiresAt: Date.now() + JWKS_CACHE_TTL_MS,
  };
  return keys;
}

function selectJwk(keys: Jwk[], header: JwtHeader): Jwk | null {
  if (header.kid) {
    const keyed = keys.find((key) => key.kid === header.kid);
    if (keyed) {
      return keyed;
    }
  }

  if (keys.length === 1) {
    return keys[0];
  }

  return null;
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
  const jwksUrl = (process.env.CACHE_REFRESH_AUTH_JWKS_URL ?? "").trim();
  if (!jwksUrl) {
    return { ok: false, error: "CACHE_REFRESH_AUTH_JWKS_URL is not configured." };
  }

  const issuer = (process.env.CACHE_REFRESH_AUTH_ISSUER ?? "").trim();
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
  if (issuer && payload.iss !== issuer) {
    return { ok: false, error: "Token issuer is invalid." };
  }
  if (!isAudienceAllowed(payload.aud, expectedAudiences)) {
    return { ok: false, error: "Token audience is invalid." };
  }
  if (!isClientAllowed(payload, expectedClients)) {
    return { ok: false, error: "Token client is not allowed." };
  }

  let keys: Jwk[];
  try {
    keys = await loadJwks(jwksUrl, jwksTimeoutMs);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to load JWKS.",
    };
  }

  const key = selectJwk(keys, header);
  if (!key) {
    return { ok: false, error: "No matching JWKS key found." };
  }

  const signature = toBytes(signaturePart);
  const valid = await verifySignature(
    `${headerPart}.${payloadPart}`,
    signature,
    key,
    header.alg,
  );

  if (!valid) {
    return { ok: false, error: "Token signature verification failed." };
  }

  return { ok: true, payload };
}
