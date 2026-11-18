import assert from "node:assert/strict";
import test from "node:test";
import {
  consumeInteractiveLogoutMarker,
  hasInteractiveLogoutMarker,
  markInteractiveLogout,
  resolvePostLogoutReturnUrl,
} from "./logoutIntent";
import type { AuthRuntimeConfig } from "./types";

function installBrowserState(origin = "https://research.suncoast.systems") {
  const values = new Map<string, string>();
  const sessionStorage = {
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    removeItem(key: string) {
      values.delete(key);
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: { origin },
      sessionStorage,
    },
  });

  return values;
}

const config: AuthRuntimeConfig = {
  enabled: true,
  clientId: "auth-gateway-public",
  scope: "openid profile email",
};

test("interactive logout marker matches the post-logout route without query-string coupling", () => {
  installBrowserState();

  markInteractiveLogout("https://research.suncoast.systems/research?from=profile#account");

  assert.equal(
    hasInteractiveLogoutMarker("https://research.suncoast.systems/research?returned=1"),
    true,
  );
  assert.equal(hasInteractiveLogoutMarker("https://research.suncoast.systems/other"), false);
});

test("interactive logout marker is consumed once by the protected-page gate", () => {
  const values = installBrowserState();
  const returnUrl = "https://research.suncoast.systems/";

  markInteractiveLogout(returnUrl);

  assert.equal(consumeInteractiveLogoutMarker(returnUrl), true);
  assert.equal(hasInteractiveLogoutMarker(returnUrl), false);
  assert.equal(values.size, 0);
});

test("post-logout return resolution mirrors the auth runtime default and configured target", () => {
  installBrowserState();

  assert.equal(resolvePostLogoutReturnUrl(config), "https://research.suncoast.systems/");
  assert.equal(
    resolvePostLogoutReturnUrl({
      ...config,
      postLogoutRedirectUri: "/signed-out",
    }),
    "https://research.suncoast.systems/signed-out",
  );
});
