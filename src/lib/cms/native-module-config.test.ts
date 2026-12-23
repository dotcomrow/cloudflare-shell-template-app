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

test("publishes scoped Directus image references without exposing arbitrary URLs", async () => {
  const fileId = "a4c2432c-77a7-46e5-9588-9efeb6c2ade9";
  const response = await nativeModuleResponse(async () => ({
    contentJson: { version: 1, modules: [], images: {
      "sign-in-logo": {file_id: fileId, alt: " Company logo ", url: "https://other.example"},
      "invalid": {file_id: "https://other.example", alt: ""},
    } },
  }));
  assert.deepEqual(await response.json(), {version: 1, modules: [], images: {
    "sign-in-logo": {file_id: fileId, alt: "Company logo"},
  }});
});

test("publishes only approved RUM settings and ignores invalid settings", async () => {
  const rum = {
    application_id: "internal-preview",
    environment: "preview",
    sample_rate: 25,
    endpoint: "https://untrusted.example/",
    token: "ignore-this-field",
    session_replay: "true",
  };
  const load = (settings: Record<string, unknown>) => async () => ({
    contentJson: { version: 1, modules: [], rum: settings },
  });
  assert.deepEqual(await (await nativeModuleResponse(load(rum))).json(), {
    version: 1, modules: [], rum: {
      application_id: "internal-preview", environment: "preview", sample_rate: 25,
    },
  });
  assert.deepEqual(await (await nativeModuleResponse(load({ ...rum, sample_rate: 101 }))).json(), {
    version: 1, modules: [],
  });
});

test("enables session replay only with an explicit boolean setting", async () => {
  const response = await nativeModuleResponse(async () => ({
    contentJson: {
      version: 1,
      modules: [],
      rum: {
        application_id: "app-preview",
        environment: "preview",
        sample_rate: 100,
        session_replay: true,
        session_replay_mode: "visual",
      },
    },
  }));
  const { rum } = await response.json() as {
    rum: { session_replay?: boolean; session_replay_mode?: string };
  };
  assert.equal(rum.session_replay, true);
  assert.equal(rum.session_replay_mode, "visual");
});
