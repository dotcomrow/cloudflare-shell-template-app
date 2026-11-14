import assert from "node:assert/strict";
import test from "node:test";
import { buildCmsPageBlockFilter } from "./page-block-filter";

test("scopes page blocks by page id when applications share a route", () => {
  const filter = buildCmsPageBlockFilter(
    {
      siteKey: "external",
      releaseChannel: "prod",
      slug: "home",
      useSlugFilter: true,
    },
    "application-page-id",
  );

  assert.deepEqual(filter, {
    _and: [
      { page_id: { _eq: "application-page-id" } },
      { site_key: { _eq: "external" } },
      { release_channel: { _eq: "prod" } },
      { page_slug: { _eq: "home" } },
    ],
  });
});

test("rejects an empty page id instead of falling back to a shared route", () => {
  assert.throws(
    () => buildCmsPageBlockFilter(
      {
        siteKey: "external",
        releaseChannel: "prod",
        slug: "home",
        useSlugFilter: true,
      },
      " ",
    ),
    /without a page id/,
  );
});
