import assert from "node:assert/strict";
import test from "node:test";
import { removeRetiredRuntimeCaches } from "../../../worker/retired-runtime-caches.js";
import {
  isApiRequest,
  isUncachedDataRequest,
  isRequestContextDocument,
  isRequestContextRscPayload,
} from "./page-runtime-cache-policy";

function input({
  mode = "cors",
  pathname = "/updates",
  rsc,
  sameOrigin = true,
}: {
  mode?: RequestMode;
  pathname?: string;
  rsc?: string;
  sameOrigin?: boolean;
} = {}) {
  return {
    request: {
      headers: new Headers(rsc === undefined ? undefined : { RSC: rsc }),
      mode,
    },
    sameOrigin,
    url: { pathname },
  };
}

test("keeps same-origin page documents out of the PWA cache", () => {
  assert.equal(isRequestContextDocument(input({ mode: "navigate" })), true);
  assert.equal(isRequestContextDocument(input({ mode: "navigate", pathname: "/api/cache/version" })), false);
  assert.equal(isRequestContextDocument(input({ mode: "navigate", sameOrigin: false })), false);
  assert.equal(isRequestContextDocument(input({ pathname: "/styles.css" })), false);
});

test("keeps same-origin RSC payloads out of the PWA cache", () => {
  assert.equal(isRequestContextRscPayload(input({ rsc: "1" })), true);
  assert.equal(isRequestContextRscPayload(input({ pathname: "/api/example", rsc: "1" })), false);
  assert.equal(isRequestContextRscPayload(input({ rsc: "1", sameOrigin: false })), false);
  assert.equal(isRequestContextRscPayload(input()), false);
});

test("treats REST, browser subscriptions and GraphQL as live, including file-like API paths", () => {
  for (const pathname of [
    "/api",
    "/api/cache/version",
    "/api/example.json",
    "/api/notifications/browser-subscriptions/id",
    "/graphql",
    "/graphql/healthz",
    "/mcp",
  ]) {
    assert.equal(isApiRequest(input({ pathname })), true, pathname);
  }
  for (const pathname of ["/", "/api-guide", "/graphql-reference", "/static/example.js"]) {
    assert.equal(isApiRequest(input({ pathname })), false, pathname);
  }
});

test("bypasses asset caches for authorized or explicitly uncached requests", () => {
  const url = { pathname: "/reports/export.png" };
  const headers = new Headers();
  assert.equal(isUncachedDataRequest({ request: { cache: "default", headers }, url }), false);
  assert.equal(isUncachedDataRequest({ request: { cache: "no-store", headers }, url }), true);
  headers.set("Authorization", "Bearer example");
  assert.equal(isUncachedDataRequest({ request: { cache: "default", headers }, url }), true);
});

test("removes legacy dynamic caches on activation and preserves static assets", async () => {
  const cacheNames = [
    "apis", "cross-origin", "next-data", "pages", "pages-rsc", "pages-rsc-prefetch",
    "start-url", "static-data-assets", "static-js-assets", "workbox-precache",
  ];
  const caches = new Set(cacheNames);
  await removeRetiredRuntimeCaches({ delete: async (name) => caches.delete(name) });
  assert.deepEqual([...caches], ["static-js-assets", "workbox-precache"]);
});
