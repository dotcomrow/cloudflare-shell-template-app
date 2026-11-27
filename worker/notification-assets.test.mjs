import assert from "node:assert/strict";
import test from "node:test";
import { cachedNotificationAssetDataUrl } from "./notification-assets.js";

function createCacheStorage() {
  const entries = new Map();
  return {
    entries,
    async open() {
      return {
        async match(key) {
          return entries.get(String(key))?.clone();
        },
        async put(key, response) {
          entries.set(String(key), response.clone());
        },
      };
    },
  };
}

function pngResponse(cacheControl = "public, max-age=300") {
  return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
    status: 200,
    headers: {
      "cache-control": cacheControl,
      "content-type": "image/png",
    },
  });
}

test("coalesces concurrent notification icon downloads", async () => {
  const cacheStorage = createCacheStorage();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    await Promise.resolve();
    return pngResponse();
  };
  const options = { cacheStorage, fetchImpl, now: () => 1_000 };

  const first = cachedNotificationAssetDataUrl("/api/cms/icon?kind=icon-192", options);
  const second = cachedNotificationAssetDataUrl("/api/cms/icon?kind=icon-192", options);
  const [firstUrl, secondUrl] = await Promise.all([first, second]);

  assert.equal(calls, 1);
  assert.equal(firstUrl, secondUrl);
  assert.match(firstUrl, /^data:image\/png;base64,/);
});

test("reuses a fresh cached icon and refreshes it after max-age", async () => {
  const cacheStorage = createCacheStorage();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return pngResponse("public, max-age=5");
  };
  const url = "/api/cms/icon?kind=icon-32";

  await cachedNotificationAssetDataUrl(url, { cacheStorage, fetchImpl, now: () => 1_000 });
  await cachedNotificationAssetDataUrl(url, { cacheStorage, fetchImpl, now: () => 5_000 });
  assert.equal(calls, 1);

  await cachedNotificationAssetDataUrl(url, { cacheStorage, fetchImpl, now: () => 7_000 });
  assert.equal(calls, 2);
});

test("uses a stale cached icon when refresh fails", async () => {
  const cacheStorage = createCacheStorage();
  const url = "/api/cms/icon?kind=icon-192";
  await cachedNotificationAssetDataUrl(url, {
    cacheStorage,
    fetchImpl: async () => pngResponse("public, max-age=1"),
    now: () => 1_000,
  });

  const dataUrl = await cachedNotificationAssetDataUrl(url, {
    cacheStorage,
    fetchImpl: async () => { throw new Error("offline"); },
    now: () => 5_000,
  });

  assert.match(dataUrl, /^data:image\/png;base64,/);
});
