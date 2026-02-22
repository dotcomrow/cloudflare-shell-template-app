import type { Jwk } from "./types";

export async function verifySignature(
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
