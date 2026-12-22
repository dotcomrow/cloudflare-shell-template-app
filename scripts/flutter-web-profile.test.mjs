import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sampleProfile = {
  app: "catalog-studio",
  release_channel: "production",
  web: { client: "flutter" },
  flutter: { module_family: "internal", display_name: "Catalog Studio" },
};

function buildProfile(t, { profile, channel = "production", origin = "https://studio.example.org" } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "flutter-web-profile-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const script = join(directory, "scripts", "flutter-web-profile.mjs");
  const profiles = join(directory, "native", "store", "profiles", sampleProfile.app);
  mkdirSync(join(directory, "scripts"), { recursive: true });
  mkdirSync(profiles, { recursive: true });
  copyFileSync(new URL("./flutter-web-profile.mjs", import.meta.url), script);
  if (profile) writeFileSync(join(profiles, "production.json"), JSON.stringify(profile));
  return spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: {
      SUNCOAST_WEB_APP: sampleProfile.app,
      SUNCOAST_WEB_CHANNEL: channel,
      SUNCOAST_WEB_ORIGIN: origin,
      SUNCOAST_WEB_AUTH_GATEWAY: "https://identity.example.org",
      SUNCOAST_WEB_AUTH_SLUG: "catalog",
    },
  });
}

test("an opted-in app uses the managed origins and sign-in slug in production", (t) => {
  const result = buildProfile(t, { profile: sampleProfile });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split("\n"), [
    "SUNCOAST_MODULE_FAMILY=internal",
    "SUNCOAST_DISPLAY_NAME=Catalog Studio",
    "SUNCOAST_APP_HOST=studio.example.org",
    "SUNCOAST_GATEWAY_HOST=identity.example.org",
    "SUNCOAST_APP_SLUG=catalog",
  ]);
});

test("preview staging skips an app whose production profile alone opts in", (t) => {
  const result = buildProfile(t, { profile: sampleProfile, channel: "preview" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
});

test("a misconfigured enabled app cannot stage a browser build", (t) => {
  const result = buildProfile(t, { profile: sampleProfile, origin: "http://studio.example.org" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /requires HTTPS app and gateway origins/);
});
