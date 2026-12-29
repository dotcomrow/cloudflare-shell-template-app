import assert from "node:assert/strict";
import test from "node:test";
import {
  listPublicUpdateSitemapEntries,
  parsePublicCmsUpdatesQuery,
  publicCmsUpdatesTestConstants,
} from "./public-cms-updates";
import {
  handlePublicCmsFunctionRequest,
  listPublicCmsFunctions,
} from "./public-cms-functions";

test("lists canonical published update sitemap entries across result pages", async () => {
  const offsets: number[] = [];
  const pages = [
    [{ slug: "first", status: "published", date_updated: "2026-12-14T20:58:22.348Z" }, { slug: "draft", status: "draft" }],
    [{ slug: "second", status: "published", published_at: "2026-12-15" }, { slug: "unsafe/path", status: "published" }],
  ];
  const result = await listPublicUpdateSitemapEntries(async (_query, variables) => {
    const items = pages[offsets.length];
    const { offset } = (variables.input as { query: { offset: number } }).query;
    offsets.push(offset);
    return {
      [publicCmsUpdatesTestConstants.action]: {
        ok: true, items, pagination: { count: items.length, total: 4, limit: 20, offset },
      },
    };
  });
  assert.deepEqual(offsets, [0, 2]);
  assert.deepEqual(result, [
    { path: "/updates/first", lastModified: "2026-12-14T20:58:22.348Z" },
    { path: "/updates/second", lastModified: "2026-12-15T00:00:00.000Z" },
  ]);
});

test("parses the supported public CMS updates query", () => {
  assert.deepEqual(
    parsePublicCmsUpdatesQuery(new URLSearchParams("category=company&tag=Product%20Strategy&q=launch&limit=10&offset=2")),
    { category: "company", tag: "Product Strategy", q: "launch", limit: 10, offset: 2 },
  );
});

test("preserves repeated category, tag, and search filters", () => {
  assert.deepEqual(
    parsePublicCmsUpdatesQuery(new URLSearchParams("category=company&category=product&tag=Cloud&tag=Strategy&q=one&q=two")),
    {
      category: ["company", "product"],
      tag: ["Cloud", "Strategy"],
      q: ["one", "two"],
      limit: 20,
      offset: 0,
    },
  );
});

test("rejects unknown, duplicate numeric, and out-of-range fields", () => {
  assert.throws(() => parsePublicCmsUpdatesQuery(new URLSearchParams("url=https://example.test")));
  assert.throws(() => parsePublicCmsUpdatesQuery(new URLSearchParams("limit=1&limit=2")));
  assert.throws(() => parsePublicCmsUpdatesQuery(new URLSearchParams("limit=101")));
  assert.throws(() => parsePublicCmsUpdatesQuery(new URLSearchParams("offset=100001")));
  assert.throws(() => parsePublicCmsUpdatesQuery(new URLSearchParams(`tag=${"x".repeat(101)}`)));
});

test("returns filtered totals independently of limit and offset", async () => {
  const calls: Array<{
    query: string;
    variables: Record<string, unknown>;
    options: Record<string, unknown>;
  }> = [];
  const response = await handlePublicCmsFunctionRequest(
    new Request("https://www-preview.suncoast.systems/api/cms/functions/cms_updates?category=company&tag=Cloud&q=launch&limit=1&offset=2"),
    "cms_updates",
    async (query, variables, options) => {
      calls.push({ query, variables, options });
      return {
        [publicCmsUpdatesTestConstants.action]: {
          ok: true,
          items: [{ id: "update-1", title: "Update" }],
          pagination: { count: 1, total: 17, limit: 1, offset: 2 },
        },
      };
    },
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await response.json(), {
    ok: true,
    items: [{ id: "update-1", title: "Update" }],
    pagination: { count: 1, total: 17, limit: 1, offset: 2 },
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0]?.query ?? "", new RegExp(publicCmsUpdatesTestConstants.action));
  assert.deepEqual(calls[0]?.variables, {
    input: { query: { category: "company", tag: "Cloud", q: "launch", limit: 1, offset: 2 } },
  });
  assert.equal(calls[0]?.options.authorization, undefined);
  assert.equal(calls[0]?.options.sanitizeErrors, true);
  assert.equal(calls[0]?.options.rejectRedirects, true);
});

test("preserves complete update records and related collections for XHR clients", async () => {
  const update = {
    id: "update-1",
    title: "Complete update",
    image: { id: "image-1", filename_download: "primary.png" },
    social_image: { id: "image-2", filename_download: "social.png" },
    sections: [{ id: "section-1", heading: "Details", paragraphs: ["Paragraph"] }],
    tags: [{
      id: "tag-1",
      name: "Product Strategy",
      slug: "product-strategy",
      junction: { id: "update-tag-1", sort: 1 },
    }],
    related_updates: [{
      id: "update-2",
      title: "Related update",
      image: { id: "image-3", filename_download: "related.png" },
      junction: { id: "related-1", sort: 1, title: "Related" },
    }],
  };
  const response = await handlePublicCmsFunctionRequest(
    new Request("https://www-preview.suncoast.systems/api/cms/functions/cms_updates?limit=1"),
    "cms_updates",
    async () => ({
      [publicCmsUpdatesTestConstants.action]: {
        ok: true,
        items: [update],
        pagination: { count: 1, total: 1, limit: 1, offset: 0 },
      },
    }),
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    items: [update],
    pagination: { count: 1, total: 1, limit: 1, offset: 0 },
  });
});

test("rejects malformed upstream pagination", async () => {
  const response = await handlePublicCmsFunctionRequest(
    new Request("https://www-preview.suncoast.systems/api/cms/functions/cms_updates?limit=2"),
    "cms_updates",
    async () => ({
      [publicCmsUpdatesTestConstants.action]: {
        ok: true,
        items: [{ id: "update-1" }],
        pagination: { count: 2, total: 1, limit: 2, offset: 0 },
      },
    }),
  );
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { ok: false, error: "service_unavailable" });
});

test("returns sanitized client and upstream failures", async () => {
  const invalid = await handlePublicCmsFunctionRequest(
    new Request("https://www-preview.suncoast.systems/api/cms/functions/cms_updates?service=other"),
    "cms_updates",
  );
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { ok: false, error: "unsupported_query_field" });

  const failed = await handlePublicCmsFunctionRequest(
    new Request("https://www-preview.suncoast.systems/api/cms/functions/cms_updates"),
    "cms_updates",
    async () => {
      throw new Error("secret upstream detail");
    },
  );
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { ok: false, error: "service_unavailable" });
});

test("exposes only explicitly registered public functions", async () => {
  assert.deepEqual(listPublicCmsFunctions().sort(), ["cms_changelog", "cms_products", "cms_updates", "public_status"]);
  const response = await handlePublicCmsFunctionRequest(
    new Request("https://www-preview.suncoast.systems/api/cms/functions/arbitrary_action"),
    "arbitrary_action",
  );
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { ok: false, error: "function_not_found" });
});

test("only the configured external preview can opt public Updates into the shared snapshot", async (t) => {
  const previousSite = process.env.DIRECTUS_CONTENT_SITE_KEY;
  const previousChannel = process.env.DIRECTUS_CONTENT_RELEASE_CHANNEL;
  t.after(() => {
    if (previousSite === undefined) delete process.env.DIRECTUS_CONTENT_SITE_KEY;
    else process.env.DIRECTUS_CONTENT_SITE_KEY = previousSite;
    if (previousChannel === undefined) delete process.env.DIRECTUS_CONTENT_RELEASE_CHANNEL;
    else process.env.DIRECTUS_CONTENT_RELEASE_CHANNEL = previousChannel;
  });
  process.env.DIRECTUS_CONTENT_SITE_KEY = "external";
  process.env.DIRECTUS_CONTENT_RELEASE_CHANNEL = "preview";
  const endpoint = "https://www-preview.suncoast.systems/api/cms/functions/cms_updates?limit=5";
  const calls: unknown[] = [];
  const graphql = async (_: string, variables: Record<string, unknown>) => {
    calls.push(variables);
    return { [publicCmsUpdatesTestConstants.action]: {
      ok: true, items: [], pagination: { count: 0, total: 0, limit: 5, offset: 0 },
    } };
  };

  const response = await handlePublicCmsFunctionRequest(new Request(endpoint), "cms_updates", graphql);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(calls[0], { input: { query: {
    limit: 5, offset: 0, site_key: "external", release_channel: "preview",
  } } });

  process.env.DIRECTUS_CONTENT_RELEASE_CHANNEL = "prod";
  const prod = await handlePublicCmsFunctionRequest(new Request(endpoint), "cms_updates", graphql);
  assert.equal(prod.status, 200);
  assert.deepEqual(calls[1], { input: { query: { limit: 5, offset: 0 } } });

  const injected = await handlePublicCmsFunctionRequest(
    new Request(endpoint + "&site_key=external&release_channel=preview"), "cms_updates", graphql,
  );
  assert.equal(injected.status, 400);
  assert.equal(calls.length, 2);
});
