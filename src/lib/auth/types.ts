export type AuthProfile = {
  sub?: string;
  name?: string;
  givenName?: string;
  familyName?: string;
  preferredUsername?: string;
  email?: string;
  emailVerified?: boolean;
  picture?: string;
  avatarUrl?: string;
  [key: string]: unknown;
};

export type AuthRuntimeConfig = {
  enabled: boolean;
  clientId: string;
  scope: string;
  audience?: string;
  gatewayUrl?: string;
  gatewayAppSlug?: string;
  gatewayCodeParam?: string;
  gatewayStartPath?: string;
  gatewayExchangePath?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  userInfoUrl?: string;
  logoutUrl?: string;
  profileReferrer?: string;
  profileReferrerUriExternal?: string;
  profileReferrerUriInternal?: string;
  redirectUri?: string;
  postLogoutRedirectUri?: string;
};

export type AuthStateStatus = "idle" | "authenticating" | "ready" | "error";

export type AuthState = {
  status: AuthStateStatus;
  isAuthenticated: boolean;
  accessToken: string;
  idToken: string;
  refreshToken: string;
  expiresAt: number | null;
  profile: AuthProfile | null;
  error: string | null;
};

export type AuthTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
  [key: string]: unknown;
};

export type AuthLoginOptions = {
  returnTo?: string;
};

export type AuthLogoutOptions = {
  returnTo?: string;
  localOnly?: boolean;
};

export type AuthCallbackResult = {
  ok: boolean;
  returnTo?: string;
  state: AuthState;
  error?: string;
};

export type AuthStateListener = (state: AuthState) => void;

export type SuncoastAuthApi = {
  config: AuthRuntimeConfig;
  accessToken: string;
  isLoggedIn: () => boolean;
  getState: () => AuthState;
  getAccessToken: () => string;
  getIdToken: () => string;
  getRefreshToken: () => string;
  getProfile: () => AuthProfile | null;
  getAvatarUrl: () => string;
  configure: (config: Partial<AuthRuntimeConfig>) => AuthRuntimeConfig;
  subscribe: (listener: AuthStateListener) => () => void;
  login: (options?: AuthLoginOptions) => Promise<void>;
  logout: (options?: AuthLogoutOptions) => Promise<void>;
  refreshSession: (force?: boolean) => Promise<boolean>;
  ensureFreshToken: (minValiditySeconds?: number) => Promise<boolean>;
  updateToken: (minValiditySeconds?: number) => Promise<boolean>;
  refreshAccessToken: (minValiditySeconds?: number) => Promise<boolean>;
  refreshToken: (minValiditySeconds?: number) => Promise<boolean>;
  refreshProfile: () => Promise<AuthProfile | null>;
  handleRedirectCallback: (callbackUrl?: string) => Promise<AuthCallbackResult>;
  setTokens: (tokens: Partial<AuthTokenResponse>) => AuthState;
  clear: () => void;
};
