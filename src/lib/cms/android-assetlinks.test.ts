import assert from "node:assert/strict";
import test from "node:test";
import { serveAndroidAssetLinks } from "./android-assetlinks";

const fingerprint = Array(32).fill("AB").join(":");
const rotatedFingerprint = Array(32).fill("12").join(":");
const fixtureApp = {
  package_name: "test.studio.android",
  sha256_cert_fingerprints: [fingerprint],
};

test("uses the request hostname and publishes only Android associations", async () => {
  const request = new Request("http://localhost:3000/.well-known/assetlinks.json?host=other.example.test", {
    headers: {
      host: "Research-Preview.example.test:443",
      "x-forwarded-host": "other.example.test",
      accept: "text/html",
    },
  });
  const result = await serveAndroidAssetLinks(request, async hostname => {
    assert.equal(hostname, "research-preview.example.test");
    return { contentJson: {
      apps: [
        { ...fixtureApp, sha256_cert_fingerprints: [fingerprint.toLowerCase(), fingerprint.replaceAll(":", "")] },
        { ...fixtureApp, sha256_cert_fingerprints: [rotatedFingerprint], private_note: "ignored" },
        { ...fixtureApp, package_name: "test.studio.second", relation: ["ignored"] },
      ],
    } };
  });
  assert.equal(result.status, 200);
  assert.match(result.headers.get("content-type") ?? "", /^application\/json/);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal(result.headers.get("location"), null);
  assert.deepEqual(await result.json(), [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: fixtureApp.package_name,
        sha256_cert_fingerprints: [fingerprint, rotatedFingerprint],
      },
    },
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "test.studio.second",
        sha256_cert_fingerprints: [fingerprint],
      },
    },
  ]);
});

test("serves an empty JSON statement list for an unconfigured hostname", async () => {
  const request = new Request("https://unconfigured.example.test/.well-known/assetlinks.json");
  const result = await serveAndroidAssetLinks(request, async () => null);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), []);
});

test("fails closed for invalid Directus configuration or a failed lookup", async () => {
  const request = new Request("https://internal.example.test/.well-known/assetlinks.json");
  for (const invalid of [
    null,
    {},
    { apps: [{ ...fixtureApp, package_name: "invalid" }] },
    { apps: [fixtureApp, { ...fixtureApp, sha256_cert_fingerprints: ["invalid"] }] },
    { apps: [{ ...fixtureApp, sha256_cert_fingerprints: [] }] },
  ]) {
    const result = await serveAndroidAssetLinks(request, async () => ({ contentJson: invalid }));
    assert.equal(result.status, 503);
    assert.deepEqual(await result.json(), []);
  }
  const result = await serveAndroidAssetLinks(request, async () => { throw new Error("Directus unavailable"); });
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), []);
});

test("rejects malformed request authorities before querying Directus", async () => {
  const request = new Request("https://localhost/.well-known/assetlinks.json", {
    headers: { host: "other.example.test@research.example.test" },
  });
  let called = false;
  const result = await serveAndroidAssetLinks(request, async () => {
    called = true;
    return null;
  });
  assert.equal(result.status, 400);
  assert.deepEqual(await result.json(), []);
  assert.equal(called, false);
});
