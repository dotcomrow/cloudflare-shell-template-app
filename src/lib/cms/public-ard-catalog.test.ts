import assert from "node:assert/strict";
import test from "node:test";
import { buildPublicArdCatalog, servePublicArdCatalog } from "./public-ard-catalog";

const origin = "https://preview.example.test";
const catalogConfig = {
  origin,
  displayName: "Example Studio",
  entries: [{
    function: "cms_updates",
    displayName: "Studio updates",
    description: "Search published product and company updates.",
    representativeQueries: ["What changed recently?", "Find product announcements."],
    url: "https://arbitrary.example.test/",
    data: { internal_only: "omitted" },
  }],
  internal_only: "omitted",
};
const request = new Request(`${origin}/.well-known/ard.json`);
const publicFunctions = ["cms_updates"];

test("builds the draft-standard catalog from public Directus fields only", async () => {
  const response = await servePublicArdCatalog(request, async () => catalogConfig, publicFunctions);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/ai-catalog+json");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    specVersion: "0.9",
    host: { displayName: "Example Studio" },
    entries: [{
      identifier: "urn:air:preview.example.test:cms_updates:dataset",
      displayName: "Studio updates",
      description: "Search published product and company updates.",
      type: "application/json",
      url: `${origin}/api/cms/functions/cms_updates`,
      representativeQueries: ["What changed recently?", "Find product announcements."],
    }],
  });
});

test("keeps a preview catalog on its configured origin and treats an absent record as opt-out", async () => {
  const otherSite = new Request("https://production.example.test/.well-known/ard.json", {
    headers: { "x-forwarded-host": "preview.example.test" },
  });
  for (const [req, config] of [
    [otherSite, catalogConfig],
    [request, null],
  ] as const) {
    const response = await servePublicArdCatalog(req, async () => config, publicFunctions);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("serves an explicitly empty catalog without looking up any pages", async () => {
  const response = await servePublicArdCatalog(
    request,
    async () => ({ ...catalogConfig, entries: [] }),
    publicFunctions,
    async () => assert.fail("The app did not opt into listing pages"),
  );
  assert.equal(response.status, 200);
  const catalog = await response.json() as { entries: unknown[] };
  assert.deepEqual(catalog.entries, []);
});

test("adds current public pages only for an opted-in origin and keeps API entries", async () => {
  const response = await servePublicArdCatalog(
    request,
    async () => ({ ...catalogConfig, includePublicPages: true }),
    publicFunctions,
    async () => [
      { slug: "home", path: "/", title: "Welcome" },
      { slug: "about", path: "/about", title: "About", description: "Meet the studio." },
      { slug: "no-longer-canonical", path: "/old", canonicalUrl: "https://other.example.test/new" },
      { slug: "unsafe", path: "//other.example.test/private" },
      { slug: "public-page", path: "/public-page", canonicalUrl: "/private" },
      { slug: "invalid-canonical", path: "/invalid", canonicalUrl: "https://[invalid" },
    ],
  );
  assert.equal(response.status, 200);
  const { entries } = await response.json() as { entries: Array<Record<string, string>> };
  assert.deepEqual(entries.map((entry) => entry.url), [
    `${origin}/api/cms/functions/cms_updates`,
    `${origin}/`,
    `${origin}/about`,
    `${origin}/public-page`,
  ]);
  assert.equal(entries[2].type, "text/html");
  assert.equal(entries[2].displayName, "About");
  assert.equal(entries[2].description, "Meet the studio.");
});

test("rejects duplicates and functions outside the code-reviewed public registry", () => {
  for (const entries of [
    [catalogConfig.entries[0], catalogConfig.entries[0]],
    [{ ...catalogConfig.entries[0], function: "private_query" }],
    [{ ...catalogConfig.entries[0], function: "../private_query" }],
    [{ ...catalogConfig.entries[0], representativeQueries: ["Only one query?"] }],
  ]) {
    assert.throws(() => buildPublicArdCatalog(
      { ...catalogConfig, entries },
      new URL(request.url),
      publicFunctions,
    ));
  }
});

test("reports Directus failures without sending the upstream error body", async () => {
  const response = await servePublicArdCatalog(request, async () => {
    throw new Error("private error details");
  }, publicFunctions);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "catalog_unavailable" });
});
