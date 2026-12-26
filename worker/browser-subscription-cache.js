/**
 * Workbox serializes this matcher into the generated service worker.
 * @param {{sameOrigin: boolean, url: Pick<URL, "pathname">}} input
 */
export function isBrowserSubscriptionRequest({ sameOrigin, url }) {
  return sameOrigin && (
    url.pathname === "/api/notifications/browser-subscriptions" ||
    url.pathname.startsWith("/api/notifications/browser-subscriptions/")
  );
}

/**
 * Remove subscription responses saved under the previous API cache policy.
 * @param {{has(name: string): Promise<boolean>, open(name: string): Promise<Pick<Cache, "keys" | "delete">>}} cacheStorage
 * @param {string} origin
 */
export async function removeCachedBrowserSubscriptionResponses(cacheStorage, origin) {
  if (!await cacheStorage.has("apis")) return;
  const apiCache = await cacheStorage.open("apis");
  const requests = await apiCache.keys();
  await Promise.all(requests.filter((request) => {
    const url = new URL(request.url);
    return isBrowserSubscriptionRequest({ sameOrigin: url.origin === origin, url });
  }).map((request) => apiCache.delete(request)));
}
