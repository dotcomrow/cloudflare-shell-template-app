import assert from "node:assert/strict";
import test from "node:test";
import { BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME } from "../../app/graphql/browser-subscription-proof";
import { SSR_ACCESS_TOKEN_COOKIE_NAMES } from "../auth/ssr-token-cookie";
import {
  cachedPageRequiresRequestTimeRendering,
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

test("static cached pages remain eligible for configured page caching", () => {
  assert.equal(
    cachedPageRequiresRequestTimeRendering({
      renderedHtml: '<main><h1>Static CMS page</h1></main>',
    }),
    false,
  );
});

test("request-context templates require a fresh server response", () => {
  assert.equal(
    cachedPageRequiresRequestTimeRendering({
      renderedHtml: '<div class="cms-request-template" data-cms-request-template="encoded"></div>',
    }),
    true,
  );
});

test("module server-state bindings require a fresh server response", () => {
  const props = encodeURIComponent(JSON.stringify({
    __serverStateBindings: {
      "input.initialEnrollment": "system.participation_enrollment",
    },
  }));
  assert.equal(
    cachedPageRequiresRequestTimeRendering({
      renderedHtml: `<div data-cms-module-props="${props}"></div>`,
    }),
    true,
  );
});

test("server-rendered sections require a fresh server response", () => {
  assert.equal(
    cachedPageRequiresRequestTimeRendering({
      renderedHtml: '<div data-cms-module-key="server-rendered-section"></div>',
    }),
    true,
  );
});
