import assert from "node:assert/strict";
import test from "node:test";
import {
  clearInteractiveLogoutMarker,
  hasInteractiveLogoutMarker,
  markInteractiveLogout,
} from "./logoutIntent";

function installBrowserState() {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        removeItem: (key: string) => values.delete(key),
        setItem: (key: string, value: string) => values.set(key, value),
      },
    },
  });
  return values;
}

test("the access gate and SSO initializer can both read the signed-out intent across mounts", () => {
  installBrowserState();

  assert.equal(hasInteractiveLogoutMarker(), false);
  markInteractiveLogout();

  assert.equal(hasInteractiveLogoutMarker(), true);
  assert.equal(hasInteractiveLogoutMarker(), true);

  clearInteractiveLogoutMarker();
  assert.equal(hasInteractiveLogoutMarker(), false);
});

test("a tab signed out before the shell update still requires explicit sign-in", () => {
  const values = installBrowserState();
  values.set("suncoast.force_login.access_denied_terminal", JSON.stringify({ url: "https://app.example.test/" }));

  assert.equal(hasInteractiveLogoutMarker(), true);
  clearInteractiveLogoutMarker();
  assert.equal(values.size, 0);
});
