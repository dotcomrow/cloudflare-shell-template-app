import assert from "node:assert/strict";
import test from "node:test";
import {
  cachedPageRequiresPrivateResponse,
  DEFAULT_BROWSER_PAGE_CACHE_CONTROL,
  DEFAULT_CDN_PAGE_CACHE_CONTROL,
  resolveCachedPageCacheHeaders,
} from "./page-cache-policy";

test("anonymous HTML defaults keep a fresh or stale shared response available", () => {
  assert.equal(DEFAULT_BROWSER_PAGE_CACHE_CONTROL, "public, max-age=0, must-revalidate");
  assert.equal(
    DEFAULT_CDN_PAGE_CACHE_CONTROL,
    "public, s-maxage=60, stale-while-revalidate=604800, stale-if-error=604800",
  );
});

test("configured public pages keep shared cache headers with request-time modules", () => {
  const headers = resolveCachedPageCacheHeaders({
    pageCacheEnabled: true,
    pageCacheBrowserMaxAgeSeconds: 0,
    pageCacheCdnMaxAgeSeconds: 60,
    pageCacheStaleWhileRevalidateSeconds: 604800,
    renderedHtml: '<div data-cms-module-key="server-rendered-section">__serverStateBindings</div>',
  });
  assert.deepEqual(headers, {
    browserCacheControl: "public, max-age=0, must-revalidate",
    cdnCacheControl: "public, s-maxage=60, stale-while-revalidate=604800, stale-if-error=604800",
  });
});

test("protected and disabled pages remain outside the shared page cache", () => {
  assert.equal(resolveCachedPageCacheHeaders({ pageCacheEnabled: false }), undefined);
  assert.equal(resolveCachedPageCacheHeaders({
    pageCacheEnabled: true,
    forceLoginForPageAccess: true,
  }), undefined);
});

test("protected page metadata prevents the anonymous fallback cache", () => {
  assert.equal(cachedPageRequiresPrivateResponse({ forceLoginForPageAccess: true }), true);
  assert.equal(cachedPageRequiresPrivateResponse({ forceLoginForPageAccess: false }), false);
});

test("page overrides inherit the durable shared-cache defaults", () => {
  assert.deepEqual(resolveCachedPageCacheHeaders({ pageCacheEnabled: true }), {
    browserCacheControl: DEFAULT_BROWSER_PAGE_CACHE_CONTROL,
    cdnCacheControl: DEFAULT_CDN_PAGE_CACHE_CONTROL,
  });
});
