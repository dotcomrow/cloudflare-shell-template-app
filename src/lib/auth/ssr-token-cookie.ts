export const SSR_ACCESS_TOKEN_COOKIE_NAME = "suncoast_ssr_access_token";
export const SSR_ACCESS_TOKEN_MAX_LENGTH = 6_000;
export const SSR_ACCESS_TOKEN_COOKIE_CHUNK_SIZE = 3_000;
export const SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES = [
  `${SSR_ACCESS_TOKEN_COOKIE_NAME}.0`,
  `${SSR_ACCESS_TOKEN_COOKIE_NAME}.1`,
] as const;
export const SSR_ACCESS_TOKEN_COOKIE_NAMES = [
  SSR_ACCESS_TOKEN_COOKIE_NAME,
  ...SSR_ACCESS_TOKEN_COOKIE_CHUNK_NAMES,
] as const;
export const SSR_ACCESS_TOKEN_SYNC_ENDPOINT = "/api/auth/ssr-token";
export const SSR_ACCESS_TOKEN_SYNC_HEADER = "x-suncoast-auth-token-sync";
