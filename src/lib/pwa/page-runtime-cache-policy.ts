type RuntimeCacheMatchInput = {
  request: Pick<Request, "headers" | "mode">;
  sameOrigin: boolean;
  url: Pick<URL, "pathname">;
};

// These matchers must remain self-contained because Workbox serializes them
// into the generated service worker.
export function isApiRequest({
  url: { pathname },
}: Pick<RuntimeCacheMatchInput, "url">): boolean {
  return pathname === "/mcp" || /^\/(?:api|graphql)(?:\/|$)/.test(pathname);
}

export function isUncachedDataRequest({
  request,
  url: { pathname },
}: {
  request: Pick<Request, "cache" | "headers">;
  url: Pick<URL, "pathname">;
}): boolean {
  return request.cache === "no-store"
    || request.headers.has("Authorization")
    || pathname.includes("/protocol/openid-connect/")
    || pathname.startsWith("/v1/auth/");
}

export function isRequestContextDocument({
  request,
  sameOrigin,
  url,
}: RuntimeCacheMatchInput): boolean {
  return sameOrigin
    && request.mode === "navigate"
    && !url.pathname.startsWith("/api/");
}

export function isRequestContextRscPayload({
  request,
  sameOrigin,
  url,
}: RuntimeCacheMatchInput): boolean {
  return sameOrigin
    && request.headers.get("RSC") === "1"
    && !url.pathname.startsWith("/api/");
}
