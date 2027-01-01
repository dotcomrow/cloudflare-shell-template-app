import assert from "node:assert/strict";
import test from "node:test";
import {
  APP_SHELL_CACHE_PAYLOAD_VERSION,
  purgeCacheEntriesByPrefix,
  readCache,
  writeCache,
} from "./cache-store";
import type { AppShellContent, D1Database, D1PreparedStatement } from "./types";

test("the persistent shell cache preserves the configured splash SVG", async () => {
  let lastBoundValues: unknown[] = [];
  const db: D1Database = {
    exec: async () => undefined,
    prepare: () => {
      const statement: D1PreparedStatement = {
        bind: (...values) => {
          lastBoundValues = values;
          return statement;
        },
        first: async () => null,
        run: async () => ({ success: true }),
      };
      return statement;
    },
  };
  const splashUrl = "/assets/bb25f50c-a722-4cac-92b6-5123d9b024aa";
  const content: AppShellContent = {
    collection: "cms_pages",
    siteKey: "external",
    slug: "home",
    languageCode: "en",
    releaseChannel: "prod",
    hero: null,
    sections: [],
    renderedHtml: "",
    headSplashImageUrl: splashUrl,
    fetchedAt: "2026-11-26T00:00:00.000Z",
    source: "origin",
    cacheKey: "app-shell:test",
    cacheState: "origin",
  };

  await writeCache(db, content.cacheKey, content);

  const payload = JSON.parse(String(lastBoundValues[1])) as Record<string, unknown>;
  assert.equal(payload.cachePayloadVersion, APP_SHELL_CACHE_PAYLOAD_VERSION);
  assert.equal(payload.headSplashImageUrl, splashUrl);
});

test("cache prefix purges compare the literal prefix without LIKE patterns", async () => {
  let preparedSql = "";
  let lastBoundValues: unknown[] = [];
  const db: D1Database = {
    exec: async () => undefined,
    prepare: (sql) => {
      preparedSql = sql;
      const statement: D1PreparedStatement = {
        bind: (...values) => {
          lastBoundValues = values;
          return statement;
        },
        first: async () => null,
        run: async () => ({ success: true, meta: { changes: 2 } }),
      };
      return statement;
    },
  };
  const prefix = "app-shell:cms_pages:app:external:preview:home:";

  const purgedEntries = await purgeCacheEntriesByPrefix(db, prefix);

  assert.match(preparedSql, /substr\(cache_key, 1, length\(\?1\)\) = \?1/);
  assert.doesNotMatch(preparedSql, /LIKE|GLOB/);
  assert.deepEqual(lastBoundValues, [prefix]);
  assert.equal(purgedEntries, 2);
});

test("cache reads use one SELECT on an existing database and initialize an empty one", async () => {
  for (const provisioned of [true, false]) {
    const queries: string[] = [];
    const row = { payload: "{}", fetched_at: 10, expires_at: 20 };
    let tableExists = provisioned;
    const db: D1Database = {
      exec: async () => undefined,
      prepare: (sql) => {
        const statement: D1PreparedStatement = {
          bind: () => statement,
          first: async <T>() => {
            queries.push("select");
            if (!tableExists) throw new Error("D1_ERROR: no such table: cms_cache: SQLITE_ERROR");
            return row as T;
          },
          run: async () => {
            assert.match(sql, /CREATE TABLE IF NOT EXISTS cms_cache/);
            queries.push("create");
            tableExists = true;
          },
        };
        return statement;
      },
    };

    assert.deepEqual(await readCache(db, "cache-key"), row);
    assert.deepEqual(queries, provisioned ? ["select"] : ["select", "create", "select"]);
  }
});
