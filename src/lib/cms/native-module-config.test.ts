import assert from "node:assert/strict";
import test from "node:test";

import { nativeModuleResponse } from "./native-module-config";

test("only publishes validated module metadata", async () => {
  const response = await nativeModuleResponse(async () => ({
    contentJson: { version: 1, modules: [
      { id: "internal.apps", label: " Apps ", endpoint: "private", html: "<script>" },
      { id: "internal.future", label: "Future", enabled: false },
      { id: "invalid ID", label: "Bad" },
    ] },
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { version: 1, modules: [
    { id: "internal.apps", label: "Apps" },
    { id: "internal.future", label: "Future", enabled: false },
  ] });
});

test("distinguishes missing configuration from invalid or unavailable data", async () => {
  assert.equal((await nativeModuleResponse(async () => null)).status, 404);
  assert.equal((await nativeModuleResponse(async () => ({contentJson: {version: 2}}))).status, 503);
  assert.equal((await nativeModuleResponse(async () => { throw new Error("fixture"); })).status, 503);
});
