import assert from "node:assert/strict";
import test from "node:test";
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
