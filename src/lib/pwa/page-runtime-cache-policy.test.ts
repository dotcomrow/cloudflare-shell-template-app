import assert from "node:assert/strict";
import test from "node:test";
import {
  isBrowserSubscriptionRequest,
  removeCachedBrowserSubscriptionResponses,
} from "../../../worker/browser-subscription-cache.js";
import {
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

test("routes browser subscription requests to the network without taking over other APIs", () => {
  const pathname = "/api/notifications/browser-subscriptions";
  assert.equal(isBrowserSubscriptionRequest(input({ pathname })), true);
  assert.equal(isBrowserSubscriptionRequest(input({ pathname: `${pathname}/subscription-id` })), true);
  assert.equal(isBrowserSubscriptionRequest(input({ pathname: `${pathname}-other` })), false);
  assert.equal(isBrowserSubscriptionRequest(input({ pathname, sameOrigin: false })), false);
});

test("removes only same-origin browser subscription responses from the old API cache", async () => {
  const origin = "https://preview.example.test";
  const path = "/api/notifications/browser-subscriptions/subscription-id?browser_installation_id=installation";
  const oldResponse = new Request(origin + path);
  const requests = [oldResponse, new Request(origin + "/api/cache/version"), new Request("https://other.example.test" + path)];
  const removed: Request[] = [];
  await removeCachedBrowserSubscriptionResponses({
    has: async (name) => name === "apis",
    open: async (name) => {
      assert.equal(name, "apis");
      return {
        keys: async () => requests,
        delete: async (request) => {
          assert.ok(request instanceof Request);
          removed.push(request);
          return true;
        },
      };
    },
  }, origin);
  assert.deepEqual(removed, [oldResponse]);
});
