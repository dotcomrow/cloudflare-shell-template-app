import assert from "node:assert/strict";
import test from "node:test";
import { buildPublicArdCatalog, servePublicArdCatalog } from "./public-ard-catalog";

const origin = "https://preview.example.test";
const publicFunctions = [{
  function: "cms_updates",
  pagePath: "/updates",
  siteKey: "external",
  displayName: "Website updates",
  description: "Search published updates.",
  representativeQueries: ["What changed recently?", "Find product announcements."],
}];
const catalogConfig = {
  origin,
  displayName: "Example Studio",
  entries: [{
    function: "cms_updates",
    displayName: "Studio updates",
    url: "https://arbitrary.example.test/",
    data: { internal_only: "omitted" },
  }],
  internal_only: "omitted",
};
const pages = [
  { slug: "home", path: "/", title: "Welcome" },
  { slug: "updates", path: "/updates", title: "Updates" },
  { slug: "about", path: "/about", title: "About", description: "Meet the studio." },
  { slug: "off-site", path: "/old", canonicalUrl: "https://other.example.test/new" },
  { slug: "unsafe", path: "//other.example.test/private" },
  { slug: "public-page", path: "/public-page", canonicalUrl: "/private" },
  { slug: "invalid-canonical", path: "/invalid", canonicalUrl: "https://[invalid" },
];
const request = new Request(`${origin}/.well-known/ard.json`);

type Catalog = { specVersion: string; host: { displayName: string }; entries: Array<Record<string, unknown>> };
async function render(configuration?: unknown, sourcePages = pages): Promise<Catalog> {
  const response = await servePublicArdCatalog(
    request, async () => ({ siteKey: "external", configuration }), publicFunctions, async () => sourcePages,
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/ai-catalog+json");
  assert.equal(response.headers.get("cache-control"), "no-store");
  return await response.json() as Catalog;
}

test("generates HTML and public API entries without a catalog record", async () => {
  const catalog = await render();
  assert.equal(catalog.host.displayName, "Welcome");
  assert.equal(catalog.specVersion, "1.0");
  assert.deepEqual(catalog.entries.map((entry) => entry.url), [
    `${origin}/api/cms/functions/cms_updates`,
    `${origin}/`,
    `${origin}/updates`,
    `${origin}/about`,
    `${origin}/public-page`,
    `${origin}/mcp/server-card`,
  ]);
  const about = catalog.entries.find(entry => entry.url === `${origin}/about`);
  assert.equal(about?.type, "text/html");
  assert.equal(about?.displayName, "About");
  assert.equal(about?.description, "Meet the studio.");
});

test("publishes identical catalogs at both discovery paths with distinct compatible URNs", async () => {
  const nestedPages = [
    ...pages,
    { slug: "nested", path: "/products/signal" },
    { slug: "escaped", path: "/products_2fsignal" },
    { slug: "encoded", path: "/fr/caf%C3%A9" },
  ];
  const responses = await Promise.all(["ard.json", "ai-catalog.json"].map((name) => servePublicArdCatalog(
    new Request(`${origin}/.well-known/${name}`),
    async () => ({ siteKey: "external" }),
    publicFunctions,
    async () => nestedPages,
  )));
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/ai-catalog+json");
  }
  const [first, second] = await Promise.all(responses.map(response => response.json() as Promise<Catalog>));
  assert.deepEqual(first, second);
  const identifiers = first.entries.map(entry => String(entry.identifier));
  assert.equal(new Set(identifiers).size, identifiers.length);
  for (const identifier of identifiers) {
    assert.match(identifier, /^urn:air:[a-zA-Z0-9.-]+(:[a-zA-Z0-9._-]+){1,2}$/);
  }
});

test("uses scoped editorial overrides and configurable inclusion without forwarding private fields", async () => {
  const catalog = await render({ ...catalogConfig, includePublicPages: false });
  assert.equal(catalog.host.displayName, "Example Studio");
  assert.deepEqual(catalog.entries.filter(entry => entry.type !== "application/mcp-server-card+json"), [{
    identifier: "urn:air:preview.example.test:cms_updates:dataset",
    displayName: "Studio updates",
    description: "Search published updates.",
    type: "application/json",
    url: `${origin}/api/cms/functions/cms_updates`,
    representativeQueries: ["What changed recently?", "Find product announcements."],
  }]);
  assert.equal((await render({ ...catalogConfig, origin: "https://other.example.test" })).host.displayName, "Welcome");
  assert.ok((await render({ ...catalogConfig, includePublicFunctions: false })).entries.every(entry => entry.type === "text/html" || entry.type === "application/mcp-server-card+json"));
});

test("supports explicit opt-out for the configured origin", async () => {
  const response = await servePublicArdCatalog(
    request, async () => ({ siteKey: "external", configuration: { origin, enabled: false } }),
    publicFunctions, async () => assert.fail("A disabled catalog must skip discovery"),
  );
  assert.equal(response.status, 404);
});

test("serves a valid empty catalog on Internal without listing any pages or APIs", async () => {
  const response = await servePublicArdCatalog(
    request,
    async () => ({ siteKey: "internal", configuration: catalogConfig }),
    publicFunctions,
    async () => assert.fail("Internal must skip public page discovery"),
  );
  assert.equal(response.status, 200);
  const catalog = await response.json() as Catalog;
  assert.deepEqual(catalog.entries, []);
});

test("omits resources without their published public page, and apps without a public homepage are empty", async () => {
  const withoutUpdates = await render(catalogConfig, pages.filter(page => page.path !== "/updates"));
  assert.ok(withoutUpdates.entries.every(entry => entry.type === "text/html" || entry.type === "application/mcp-server-card+json"));
  assert.deepEqual((await render(catalogConfig, pages.filter(page => page.path !== "/"))).entries, []);
});

test("rejects duplicates and unapproved functions when assembling a catalog", () => {
  for (const entries of [
    [publicFunctions[0], publicFunctions[0]],
    [{ ...publicFunctions[0], function: "private_query" }],
    [{ ...publicFunctions[0], function: "../private_query" }],
    [{ ...publicFunctions[0], representativeQueries: ["Only one query?"] }],
  ]) {
    assert.throws(() => buildPublicArdCatalog(
      { ...catalogConfig, entries },
      new URL(request.url),
      ["cms_updates"],
    ));
  }
});

test("reports Directus failures without sending the upstream error body", async () => {
  const response = await servePublicArdCatalog(request, async () => {
    throw new Error("private error details");
  }, publicFunctions, async () => []);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "catalog_unavailable" });
});

test("a public runtime projection requires both a published page and a service binding at this release", async () => {
  const status = {
    function: "public_status", pagePath: "/status", siteKey: "external",
    displayName: "Service status", description: "Read published status.",
    representativeQueries: ["Are all services up?", "When was the last check?"],
    runtimeService: "public_status",
  };
  const response = await servePublicArdCatalog(request, async () => ({ siteKey: "external" }),
    [status, { ...status, function: "other_status", runtimeService: "other_status" }],
    async () => [...pages, { slug: "status", path: "/status" }],
    async services => {
      assert.deepEqual(services, ["public_status", "other_status"]);
      return new Set(["public_status"]);
    },
  );
  const catalog = await response.json() as Catalog;
  assert.deepEqual(catalog.entries.filter(entry => entry.type === "application/json").map(entry => entry.url),
    [`${origin}/api/cms/functions/public_status`]);
});
