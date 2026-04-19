import { parseCsvValues } from "./utils";

export function normalizeIssuer(value: string): string | null {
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

export function toJwksUrlFromIssuer(issuer: string): string | null {
  const normalizedIssuer = normalizeIssuer(issuer);
  if (!normalizedIssuer) {
    return null;
  }

  return normalizeUrl(`${normalizedIssuer}/protocol/openid-connect/certs`);
}

export function issuerMatches(actualIssuer: string | undefined, expectedIssuer: string): boolean {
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

export function resolveExpectedIssuers(): string[] {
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

export function resolveJwksUrls(expectedIssuers: string[]): string[] {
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

export function appendJwksUrl(
  urls: string[],
  candidate: string | null,
): string[] {
  if (!candidate) {
    return urls;
  }

  if (urls.includes(candidate)) {
    return [candidate, ...urls.filter((url) => url !== candidate)];
  }

  return [candidate, ...urls];
}
