const RETIRED_RUNTIME_CACHE_NAMES = [
  "apis",
  "cross-origin",
  "next-data",
  "pages",
  "pages-rsc",
  "pages-rsc-prefetch",
  "start-url",
  "static-data-assets",
];

/** @param {Pick<CacheStorage, "delete">} cacheStorage */
export async function removeRetiredRuntimeCaches(cacheStorage) {
  await Promise.all(RETIRED_RUNTIME_CACHE_NAMES.map((name) => cacheStorage.delete(name)));
}
