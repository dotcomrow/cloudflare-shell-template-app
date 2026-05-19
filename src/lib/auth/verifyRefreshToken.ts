import { isAudienceAllowed, isClientAllowed } from "./verifyRefreshToken/claims";
import { DEFAULT_JWKS_TIMEOUT_MS } from "./verifyRefreshToken/constants";
import { verifySignature } from "./verifyRefreshToken/crypto";
import { loadJwksFromCandidates, selectCandidateJwks } from "./verifyRefreshToken/jwks";
import type {
  Jwk,
  JwtHeader,
  JwtPayload,
  VerificationResult,
} from "./verifyRefreshToken/types";
import { decodeJwtPart, parseCsvValues, parsePositiveInt, toBytes } from "./verifyRefreshToken/utils";
import {
  issuerMatches,
  resolveExpectedIssuers,
  resolveJwksUrls,
  toJwksUrlFromIssuer,
} from "./verifyRefreshToken/urls";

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

  const jwksUrls = resolveJwksUrls(expectedIssuers);
  const issuerDerivedJwksUrl = toJwksUrlFromIssuer(payload.iss ?? "");
  if (issuerDerivedJwksUrl && !jwksUrls.includes(issuerDerivedJwksUrl)) {
    jwksUrls.push(issuerDerivedJwksUrl);
  }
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
