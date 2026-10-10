import assert from "node:assert/strict";
import test from "node:test";
import { fetchAppShellRouteCacheVersion } from "./cache-version-route";
import type { AppShellCacheVersion } from "./directus/types";

function version(slug: string, contentHash: string | null): AppShellCacheVersion {
  return {
    cacheKey: `cache:${slug}`,
    slug,
    languageCode: "en",
    contentHash,
    cacheState: contentHash ? "hit-fresh" : "miss",
  };
}

test("resolves a dynamic article version without falling back to home", async () => {
  const calls: string[] = [];
  const result = await fetchAppShellRouteCacheVersion(
    "updates/building-in-public",
    "en",
    async ({ slug }) => {
      calls.push(slug ?? "home");
      if (slug === "updates/:slug") {
        return version(slug, "v1-115b4309");
      }
      return version(slug ?? "home", null);
    },
  );

  assert.deepEqual(calls, ["updates/building-in-public", "updates/:slug"]);
  assert.equal(calls.includes("home"), false);
  assert.equal(result.slug, "updates/:slug");
  assert.equal(result.contentHash, "v1-115b4309");
});

test("keeps an exact page version higher priority than a dynamic pattern", async () => {
  const calls: string[] = [];
  const result = await fetchAppShellRouteCacheVersion(
    "updates/special-article",
    "en",
    async ({ slug }) => {
      calls.push(slug ?? "home");
      return version(slug ?? "home", "v1-exact");
    },
  );
  assert.deepEqual(calls, ["updates/special-article"]);
  assert.equal(result.contentHash, "v1-exact");
});
