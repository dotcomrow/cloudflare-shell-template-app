import assert from "node:assert/strict";
import { test } from "node:test";

import { serveAppleAssociation } from "./apple-association";

const appID = "ABCDE12345.systems.suncoast.internal.preview";
const request = new Request("http://localhost:3000/.well-known/apple-app-site-association?host=other.example", {
  headers: { host: "internal-preview.example.com", "x-forwarded-host": "production.example" },
});

test("serves only the requested hostname's validated authentication associations", async () => {
  const result = await serveAppleAssociation(request, async hostname => {
    assert.equal(hostname, "internal-preview.example.com");
    return { contentJson: { apps: [appID, appID] } };
  });
  assert.equal(result.status, 200);
  assert.match(result.headers.get("content-type") ?? "", /^application\/json/);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(await result.json(), { webcredentials: { apps: [appID] } });
});

test("missing and invalid configuration never expands the allowed app list", async () => {
  const missing = await serveAppleAssociation(request, async () => null);
  assert.equal(missing.status, 404);
  const invalid = await serveAppleAssociation(request, async () => ({ contentJson: { apps: [appID, "*"] } }));
  assert.equal(invalid.status, 503);
  assert.deepEqual(await invalid.json(), { webcredentials: { apps: [] } });
});
