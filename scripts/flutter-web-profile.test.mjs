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
  flutter: { display_name: "Catalog Studio" },
};

function buildProfile(t, { profile, channel = "production", origin = "https://studio.example.org", metadata } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "flutter-web-profile-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const script = join(directory, "scripts", "flutter-web-profile.mjs");
  const profiles = join(directory, "native", "apps", sampleProfile.app, "store");
  mkdirSync(join(directory, "scripts"), { recursive: true });
  mkdirSync(profiles, { recursive: true });
  copyFileSync(new URL("./flutter-web-profile.mjs", import.meta.url), script);
  if (profile) writeFileSync(join(profiles, "production.json"), JSON.stringify(profile));
  if (metadata) {
    mkdirSync(join(directory, "public"));
    writeFileSync(join(directory, "public", "release-metadata.json"), JSON.stringify(metadata));
  }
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
    "SUNCOAST_DISPLAY_NAME=Catalog Studio",
    "SUNCOAST_APP_HOST=studio.example.org",
    "SUNCOAST_GATEWAY_HOST=identity.example.org",
    "SUNCOAST_APP_SLUG=catalog",
  ]);
});

test("Flutter web uses only the current channel's reviewed build version", (t) => {
  const version = "prod-20261222001500-b869ec1ecc";
  const production = buildProfile(t, { profile: sampleProfile, metadata: { version, environment: "production" } });
  assert.equal(production.status, 0, production.stderr);
  assert.ok(production.stdout.split("\n").includes(`SUNCOAST_BUILD_VERSION=${version}`));

  const preview = buildProfile(t, { profile: sampleProfile, metadata: { version, environment: "preview" } });
  assert.equal(preview.status, 0, preview.stderr);
  assert.doesNotMatch(preview.stdout, /SUNCOAST_BUILD_VERSION=/);

  const invalid = buildProfile(t, { profile: sampleProfile, metadata: { version: "bad\nSUNCOAST_APP_HOST=example.org", environment: "production" } });
  assert.equal(invalid.status, 0, invalid.stderr);
  assert.doesNotMatch(invalid.stdout, /SUNCOAST_BUILD_VERSION=|SUNCOAST_APP_HOST=example\.org/);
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
