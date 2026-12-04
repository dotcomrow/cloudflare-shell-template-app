type RuntimeCacheMatchInput = {
  request: Pick<Request, "headers" | "mode">;
  sameOrigin: boolean;
  url: Pick<URL, "pathname">;
};

// These matchers must remain self-contained because Workbox serializes them
// into the generated service worker.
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
