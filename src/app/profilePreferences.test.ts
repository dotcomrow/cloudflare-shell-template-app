import assert from "node:assert/strict";
import test from "node:test";
import { shouldShowProfilePreferences } from "./profilePreferences";

test("shows Preferences for an authenticated user when the app-site setting is enabled", () => {
  assert.equal(shouldShowProfilePreferences(true, true), true);
});

test("hides Preferences when the app-site setting is disabled", () => {
  assert.equal(shouldShowProfilePreferences(true, false), false);
});

test("hides Preferences for signed-out users even when the app-site setting is enabled", () => {
  assert.equal(shouldShowProfilePreferences(false, true), false);
});
