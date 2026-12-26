import assert from "node:assert/strict";
import test from "node:test";
import { resolveCachedPageCacheHeaders } from "./page-cache-policy";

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
