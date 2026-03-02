export type JwtHeader = {
  alg?: string;
  kid?: string;
  typ?: string;
};

export type JwtPayload = {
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

export type Jwk = {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
};

export type JwksResponse = {
  keys?: Jwk[];
};

export type VerificationResult =
  | { ok: true; payload: JwtPayload }
  | { ok: false; error: string };

export type CachedJwks = {
  loadedAt: number;
  expiresAt: number;
  keys: Jwk[];
};
