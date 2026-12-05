import { BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME } from "../../app/graphql/browser-subscription-proof";
import { SSR_ACCESS_TOKEN_COOKIE_NAMES } from "../auth/ssr-token-cookie";

type HeaderReader = Pick<Headers, "has">;
type CookieReader = {
  has(name: string): boolean;
};

type CachedPagePayload = {
  renderedHtml?: unknown;
};

const REQUEST_TIME_RENDER_MARKERS = [
  "data-cms-request-template=",
  "__serverStateBindings",
  'data-cms-module-key="server-rendered-section"',
] as const;

export function requestHasPrivatePageState(
  headers: HeaderReader,
  cookies: CookieReader,
): boolean {
  return headers.has("authorization")
    || SSR_ACCESS_TOKEN_COOKIE_NAMES.some((name) => cookies.has(name))
    || cookies.has(BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME);
}

export function cachedPageRequiresRequestTimeRendering(
  payload: CachedPagePayload,
): boolean {
  const renderedHtml = typeof payload.renderedHtml === "string"
    ? payload.renderedHtml
    : "";
  return REQUEST_TIME_RENDER_MARKERS.some((marker) => renderedHtml.includes(marker));
}
