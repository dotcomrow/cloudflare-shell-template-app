const NOTIFICATION_ASSET_CACHE = "suncoast-shell-notification-assets-v1";
const DEFAULT_NOTIFICATION_ASSET_MAX_AGE_MS = 5 * 60 * 1000;
const inFlightAssets = new Map();

function cachedAt(response) {
  const value = Number.parseInt(response.headers.get("x-suncoast-cached-at") || "", 10);
  return Number.isFinite(value) ? value : 0;
}

function responseMaxAgeMs(response) {
  const cacheControl = response.headers.get("cache-control") || "";
  const match = cacheControl.match(/(?:^|,)\s*max-age=(\d+)/i);
  if (!match) return DEFAULT_NOTIFICATION_ASSET_MAX_AGE_MS;
  const seconds = Number.parseInt(match[1], 10);
  return Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : DEFAULT_NOTIFICATION_ASSET_MAX_AGE_MS;
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

async function responseDataUrl(response) {
  const contentType = response.headers.get("content-type") || "application/octet-stream";
  const bytes = new Uint8Array(await response.arrayBuffer());
  return `data:${contentType};base64,${bytesToBase64(bytes)}`;
}

async function cacheableResponse(response, now) {
  const body = await response.arrayBuffer();
  const headers = new Headers(response.headers);
  headers.set("x-suncoast-cached-at", String(now));
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function loadNotificationAsset(url, options) {
  const cacheStorage = options.cacheStorage;
  const fetchImpl = options.fetchImpl;
  const now = options.now();
  const cache = await cacheStorage.open(NOTIFICATION_ASSET_CACHE);
  const cached = await cache.match(url);

  if (cached && now - cachedAt(cached) < responseMaxAgeMs(cached)) {
    return responseDataUrl(cached);
  }

  try {
    const response = await fetchImpl(url, { cache: "no-store", credentials: "same-origin" });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok || !contentType.toLowerCase().startsWith("image/")) {
      throw new Error(`Notification asset returned ${response.status}.`);
    }
    const stored = await cacheableResponse(response, now);
    await cache.put(url, stored.clone());
    return responseDataUrl(stored);
  } catch {
    if (cached) return responseDataUrl(cached);
    return url;
  }
}

/**
 * Converts the shell's same-origin notification icons to cached data URLs.
 * Native notification renderers otherwise refetch the same icon and badge for
 * every message, bypassing the page's normal image reuse.
 */
export function cachedNotificationAssetDataUrl(url, options = {}) {
  const cacheStorage = options.cacheStorage || caches;
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || Date.now;
  const key = String(url);
  const existing = inFlightAssets.get(key);
  if (existing) return existing;

  const promise = loadNotificationAsset(key, { cacheStorage, fetchImpl, now });
  inFlightAssets.set(key, promise);
  const clear = () => {
    if (inFlightAssets.get(key) === promise) inFlightAssets.delete(key);
  };
  void promise.then(clear, clear);
  return promise;
}
