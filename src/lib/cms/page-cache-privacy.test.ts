import assert from "node:assert/strict";
import test from "node:test";
import { BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME } from "../../app/graphql/browser-subscription-proof";
import { SSR_ACCESS_TOKEN_COOKIE_NAMES } from "../auth/ssr-token-cookie";
import {
  requestHasPrivatePageState,
} from "./page-cache-privacy";

function cookieReader(...names: string[]) {
  const cookies = new Set(names);
  return { has: (name: string) => cookies.has(name) };
}

test("public requests remain eligible for page caching", () => {
  assert.equal(requestHasPrivatePageState(new Headers(), cookieReader("theme")), false);
});

test("authorization and shell access-token cookies make page state private", () => {
  assert.equal(
    requestHasPrivatePageState(new Headers({ authorization: "Bearer token" }), cookieReader()),
    true,
  );
  assert.equal(
    requestHasPrivatePageState(new Headers(), cookieReader(SSR_ACCESS_TOKEN_COOKIE_NAMES[0])),
    true,
  );
});

test("browser subscription proof makes enrollment page state private", () => {
  assert.equal(
    requestHasPrivatePageState(
      new Headers(),
      cookieReader(BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME),
    ),
    true,
  );
});
