import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCmsContentRouteCandidates,
  matchCmsContentRoutePattern,
  normalizeCmsContentRoutePattern,
} from "./cache-key";

test("normalizes CMS route patterns without treating request paths as patterns", () => {
  assert.equal(normalizeCmsContentRoutePattern("/updates/:slug/"), "updates/:slug");
  assert.equal(normalizeCmsContentRoutePattern("updates/:bad-name"), undefined);
});

test("matches an updates article path and extracts its slug", () => {
  assert.deepEqual(
    matchCmsContentRoutePattern("updates/:slug", "updates/my-first-post"),
    { slug: "my-first-post" },
  );
  assert.equal(matchCmsContentRoutePattern("updates/:slug", "products/my-first-post"), undefined);
});

test("tries a literal page before the dynamic updates page", () => {
  assert.deepEqual(buildCmsContentRouteCandidates("updates/my-first-post"), [
    "updates/my-first-post",
    "updates/:slug",
  ]);
});
