import assert from "node:assert/strict";
import test from "node:test";
import {
  guardPublicHtmlResponse,
  hasRecentPublicHtmlRender,
  preparePublicHtmlCacheRequest,
  readPublicDocumentWarmPaths,
  restorePublicHtmlFallback,
} from "../../../cloudflare-worker/public-html-edge-cache";
import type { D1Database } from "./directus/types";
import {
  preparePublicHtmlSnapshots,
  readPublicHtmlSnapshot,
  writePublicHtmlSnapshot,
} from "../../../cloudflare-worker/public-html-snapshot";
import {
  completePublicDocumentEnrollment,
  ENCODED_BROWSER_ENROLLMENT_SLOT,
  SHARED_HTML_ENROLLMENT_HEADER,
} from "./public-document-enrollment";

const host = "www-preview.suncoast.systems";
const publicMetadata = {
  slug: "updates",
  pageCacheEnabled: 1,
  pageCacheCdnMaxAgeSeconds: 60,
  forceLoginForPageAccess: 0,
  contentHash: "v1-fixture",
};

function bindings(row: Record<string, unknown> | null = publicMetadata, failuresRemaining = 0) {
  const keys: string[] = [];
  let cachedRow = row;
  const db = {
    prepare() {
      return {
        bind(key: string) {
          keys.push(key);
          return this;
        },
        async first() {
          if (failuresRemaining > 0) {
            failuresRemaining--;
            throw new Error("D1 unavailable");
          }
          return cachedRow;
        },
      };
    },
  } as unknown as D1Database;
  return {
    env: {
      APP_PUBLIC_HTML_EDGE_CACHE_HOST: host,
      DIRECTUS_CONTENT_RELEASE_CHANNEL: "preview",
      DIRECTUS_CONTENT_SITE_KEY: "external",
      CACHE: db,
    },
    keys,
    write(row: Record<string, unknown>) {
      cachedRow = row;
    },
  };
}

test("scheduled warming includes canonical sitemap pages and update articles", async () => {
  const origin = `https://${host}`;
  const values = [
    `${origin}/about`,
    `${origin}/updates`,
    `${origin}/updates/fixture-update`,
    `${origin}/about`,
    `${origin}/updates?category=product`,
    `${origin}/api/private`,
    `${origin}/mcp`,
    "https://other.example/about",
    "not-a-url",
  ];
  const paths = await readPublicDocumentWarmPaths(origin, async (request) => {
    assert.equal(request.url, `${origin}/sitemap.xml`);
    assert.equal(request.headers.get("Host"), host);
    assert.equal(request.headers.get("Authorization"), null);
    assert.equal(request.headers.get("Cookie"), null);
    const entries = values.map((value) => `<url><loc>${value}</loc></url>`).join("");
    return new Response(`<urlset>${entries}</urlset>`, { headers: { "Content-Type": "application/xml" } });
  });
  assert.deepEqual(paths, {
    paths: ["/updates", "/about", "/updates/fixture-update"],
    sitemapComplete: true,
  });
});

test("scheduled warming keeps priority routes available when sitemap reading fails", async () => {
  const paths = await readPublicDocumentWarmPaths(`https://${host}`, async () => new Response(null, { status: 503 }));
  assert.deepEqual(paths, {
    paths: ["/", "/changelog", "/roadmap", "/status", "/updates"],
    sitemapComplete: false,
  });
});

test("the gateway canonicalizes public HTML and keys it by language and CMS revision", async () => {
  const { env, keys } = bindings();
  const request = new Request(`https://${host}/updates`, {
    headers: { Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9", "X-Arbitrary": "value" },
  });
  const result = await preparePublicHtmlCacheRequest(request, env);
  assert.deepEqual(result?.props, { host, language: "en", revision: publicMetadata.contentHash });
  assert.deepEqual(Object.fromEntries(result!.request.headers), { accept: "text/html", "accept-language": "en" });
  assert.match(keys[0], /:external:preview:updates:en$/);
});

test("production uses its own opted-in hostname and CMS revision", async () => {
  const { env, keys } = bindings();
  const productionHost = "www.example.test";
  const productionEnv = {
    ...env,
    APP_PUBLIC_HTML_EDGE_CACHE_HOST: productionHost,
    DIRECTUS_CONTENT_RELEASE_CHANNEL: "prod",
  };
  const result = await preparePublicHtmlCacheRequest(
    new Request(`https://${productionHost}/updates`), productionEnv,
  );
  assert.equal(result?.props.host, productionHost);
  assert.match(keys[0], /:external:prod:updates:en$/);
  assert.equal(await preparePublicHtmlCacheRequest(new Request(`https://${host}/updates`), productionEnv), undefined);
  assert.equal(await preparePublicHtmlCacheRequest(new Request(`https://${productionHost}/updates`, {
    headers: { Authorization: "Bearer browser-credential" },
  }), productionEnv), undefined);
});

test("normal browser cookies and subscription ownership share the same anonymous document", async () => {
  const { env } = bindings();
  const url = `https://${host}/updates`;
  const baseline = await preparePublicHtmlCacheRequest(new Request(url), env);
  const result = await preparePublicHtmlCacheRequest(new Request(url, { headers: {
    Accept: "text/html",
    Cookie: "_ga=fixture; _ga_ABC=fixture; __cf_bm=fixture; suncoast_auth_present=1; suncoast_browser_id=browser; suncoast_browser_subscription_proof=proof",
  } }), env);
  assert.ok(result && baseline);
  assert.deepEqual(result.props, baseline.props);
  assert.equal(result.request.url, baseline.request.url);
  assert.deepEqual(Object.fromEntries(result.request.headers), Object.fromEntries(baseline.request.headers));
  assert.equal(result.request.headers.get("Cookie"), null);
});

test("only bounded public filters and pagination have separate shared documents", async () => {
  for (const [slug, query] of [["changelog", "page=2"], ["changelog", "type=fix"], ["updates", "category=product"]]) {
    const { env } = bindings({ ...publicMetadata, slug });
    const url = `https://${host}/${slug}?${query}`;
    const result = await preparePublicHtmlCacheRequest(new Request(url), env);
    assert.equal(result?.request.url, url);
  }
});

test("exact public CMS paths and the configured home page can use the cache", async () => {
  for (const [path, slug] of [["/", "home"], ["/about", "about"], ["/products/signal", "products/signal"]]) {
    const { env, keys } = bindings({ ...publicMetadata, slug });
    const request = new Request(`https://${host}${path}`, { headers: { "Accept-Language": "fr-FR" } });
    const result = await preparePublicHtmlCacheRequest(request, { ...env, DIRECTUS_CONTENT_SLUG: "home" });
    assert.equal(result?.props.language, "fr-FR");
    assert.ok(keys.at(-1)?.endsWith(`:${slug.replace("/", "-")}:fr-fr`));
  }
});

test("generic CMS paths cannot inherit a wildcard page cache policy", async () => {
  const { env, keys } = bindings(null);
  await preparePublicHtmlCacheRequest(new Request(`https://${host}/products/signal`), env);
  assert.equal(keys.length, 1);
  await preparePublicHtmlCacheRequest(new Request(`https://${host}/updates/sample`), env);
  assert.equal(keys.length, 3);
  assert.match(keys.at(-1) ?? "", /updates-slug:en$/);
  const collidingRow = bindings({ ...publicMetadata, slug: "products-signal" });
  const result = await preparePublicHtmlCacheRequest(new Request(`https://${host}/products/signal`), collidingRow.env);
  assert.equal(result, undefined);
});

test("private, non-document, and out-of-scope requests skip the cache lookup", async () => {
  const { env, keys } = bindings();
  const options: [string, RequestInit?][] = [
    ["/updates", { headers: { Cookie: "suncoast_ssr_access_token=fixture" } }],
    ["/updates", { headers: { Cookie: "_ga=fixture; suncoast_ssr_access_token.0=fixture" } }],
    ["/updates", { headers: { Cookie: "unknown_session=fixture" } }],
    ["/updates", { headers: { Cookie: "CF_Authorization=fixture" } }],
    ["/updates", { headers: { Authorization: "Bearer fixture" } }],
    ["/status", { headers: { "Cf-Access-Jwt-Assertion": "fixture" } }],
    ["/updates", { headers: { RSC: "1" } }],
    ["/updates", { headers: { Accept: "text/markdown" } }],
    ["/updates", { headers: { Range: "bytes=0-40" } }],
    ["/updates", { method: "HEAD" }],
    ["/updates?category=company&category=product"],
    ["/updates?category=private"],
    ["/updates/sample?page=2"],
    ["/changelog?q=public-looking-search"],
    ["/changelog?page=1000000"],
    ["/api/notifications/browser-subscriptions"],
    ["/updates/news/"],
    ["/auth/callback"],
    ["/manifest.json"],
    ["/flutter/settings"],
  ];
  for (const [path, init] of options) {
    assert.equal(await preparePublicHtmlCacheRequest(new Request(`https://${host}${path}`, init), env), undefined);
  }
  assert.equal(await preparePublicHtmlCacheRequest(new Request("https://other.example/status"), env), undefined);
  assert.equal(await preparePublicHtmlCacheRequest(new Request(`https://${host}/status`), {
    ...env, DIRECTUS_CONTENT_RELEASE_CHANNEL: "development",
  }), undefined);
  assert.equal(await preparePublicHtmlCacheRequest(new Request(`https://${host}/status`), {
    ...env, DIRECTUS_CONTENT_SITE_KEY: "internal",
  }), undefined);
  assert.deepEqual(keys, []);
});

test("an unknown, unversioned, protected, or opted-out CMS page cannot read a cached response", async () => {
  for (const metadata of [
    null,
    { ...publicMetadata, contentHash: undefined },
    { ...publicMetadata, forceLoginForPageAccess: 1 },
    { ...publicMetadata, forceLoginForPageAccess: undefined },
    { ...publicMetadata, requiredRoleForPageAccess: "member" },
    { ...publicMetadata, pageCacheEnabled: 0 },
    { ...publicMetadata, pageCacheCdnMaxAgeSeconds: 0 },
  ]) {
    assert.equal(await preparePublicHtmlCacheRequest(
      new Request(`https://${host}/updates`, { headers: {
        Cookie: "suncoast_browser_subscription_proof=proof",
      } }), bindings(metadata).env,
    ), undefined);
  }
});

test("a transient metadata lookup failure does not bypass warm public HTML", async () => {
  const { env, keys } = bindings(publicMetadata, 1);
  const result = await preparePublicHtmlCacheRequest(new Request(`https://${host}/updates`), env);

  assert.equal(result?.props.revision, publicMetadata.contentHash);
  assert.equal(keys.length, 2);
});

test("a metadata retry still requires the current public policy", async () => {
  const request = new Request(`https://${host}/updates`);
  const unavailable = bindings(publicMetadata, 2);
  const protectedPage = bindings({ ...publicMetadata, forceLoginForPageAccess: 1 }, 1);

  assert.equal(await preparePublicHtmlCacheRequest(request, unavailable.env), undefined);
  assert.equal(await preparePublicHtmlCacheRequest(request, protectedPage.env), undefined);
});

test("a scheduled warmer seeds missing metadata and rechecks the new public policy", async () => {
  const request = new Request(`https://${host}/updates`);
  const cold = bindings(null);
  assert.equal(await preparePublicHtmlCacheRequest(request, cold.env), undefined);
  await assert.rejects(
    preparePublicHtmlCacheRequest(request, cold.env, async () => {}),
    /metadata unavailable after seeding/,
  );

  const result = await preparePublicHtmlCacheRequest(request, cold.env, async (language) => {
    assert.equal(language, "en");
    cold.write(publicMetadata);
  });
  assert.equal(result?.props.revision, publicMetadata.contentHash);

  const protectedPage = bindings(null);
  assert.equal(await preparePublicHtmlCacheRequest(request, protectedPage.env, async () => {
    protectedPage.write({ ...publicMetadata, forceLoginForPageAccess: 1 });
  }), undefined);
  assert.equal(await preparePublicHtmlCacheRequest(request, protectedPage.env,
    async () => assert.fail("an existing protected row must not be seeded")), undefined);
});

const edgePolicy = "public, max-age=60, stale-while-revalidate=604800, stale-if-error=604800";
function html(main: string, options: ResponseInit = {}) {
  return new Response(`<div data-shell-build-version="fixture"><main>${main}</main></div>`, {
    ...options,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Cloudflare-CDN-Cache-Control": edgePolicy,
      ...options.headers,
    },
  });
}

test("only complete public HTML keeps the edge freshness directives", async () => {
  const cases = [
    ["/status", "<p>Status generated: 2026-12-26T12:00:00Z</p>"],
    ["/updates", '<a href="/updates/sample-update">A published update</a>'],
    ["/updates/sample-update", '<h1 class="update-article-header__title">A published update</h1>'],
  ];
  for (const [path, body] of cases) {
    const output = await guardPublicHtmlResponse(html(body), new Request(`https://${host}${path}`));
    assert.equal(output.headers.get("Cloudflare-CDN-Cache-Control"), edgePolicy);
    assert.match(await output.text(), /<main>/);
  }
});

test("a generic CMS page must render the same public revision that was selected", async () => {
  const request = new Request(`https://${host}/about`);
  const root = '<div id="cms-root" data-content-hash="v1-fixture" data-cache-state="hit-fresh"><h1>About</h1></div>';
  const current = await guardPublicHtmlResponse(html(root), request, "v1-fixture");
  assert.equal(current.headers.get("Cloudflare-CDN-Cache-Control"), edgePolicy);
  const old = await guardPublicHtmlResponse(html(root), request, "v2-fixture");
  assert.equal(old.status, 503);
  const protectedPage = await guardPublicHtmlResponse(
    html(root.replace("data-cache-state", 'data-force-login-for-page-access="true" data-cache-state')),
    request,
    "v1-fixture",
  );
  assert.equal(protectedPage.headers.get("Cache-Control"), "no-store");
});

test("an empty changelog refresh cannot replace the published releases", async () => {
  const request = new Request(`https://${host}/changelog`);
  const root = '<div id="cms-root" data-content-hash="v1-fixture" data-cache-state="hit-fresh">';
  const releases = await guardPublicHtmlResponse(
    html(`${root}<h3 class="changelog-release__title">Published release</h3></div>`), request, "v1-fixture",
  );
  assert.equal(releases.headers.get("Cloudflare-CDN-Cache-Control"), edgePolicy);

  const empty = await guardPublicHtmlResponse(
    html(`${root}<h1>Changelog</h1><p>No release data</p></div>`), request, "v1-fixture",
  );
  assert.equal(empty.status, 503);
  assert.equal(empty.headers.get("Cloudflare-CDN-Cache-Control"), "no-store");
});

test("the edge delivers personalized SSR props and hydration from the same cached document", async () => {
  const url = `https://${host}/updates`;
  const markup = `<div data-cms-module-props="%7B%22state%22%3A${ENCODED_BROWSER_ENROLLMENT_SLOT}%7D"></div>`;
  const hydration = `<script>self.__next_f.push([1,${JSON.stringify(markup)}]);</script>`;
  const sharedBody = `<div data-shell-build-version="fixture"><main><a href="/updates/sample">Published update</a>${markup}</main>${hydration}</div>`;
  const shared = await guardPublicHtmlResponse(new Response(sharedBody, {
    headers: { "Content-Type": "text/html", "Cloudflare-CDN-Cache-Control": edgePolicy },
  }), new Request(url));
  assert.equal(shared.headers.get(SHARED_HTML_ENROLLMENT_HEADER), "present");
  assert.equal(shared.headers.get("Cloudflare-CDN-Cache-Control"), edgePolicy);

  const calls: { proof: string; releaseChannel: string }[] = [];
  const values = {
    ["a".repeat(48)]: { available: true, permission: "granted", email: "subscriber@example.test" },
    ["b".repeat(48)]: { available: true, permission: "granted", email: "</script><script>alert(1)</script>@example.test" },
  };
  const binding = { fetch: async (_url: unknown, init?: RequestInit) => {
    assert.equal(init?.method, "POST");
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.handlerKey, "outbound.notification_enrollment");
    const proof = payload.context.browserSubscriptionProof as string;
    calls.push({ proof, releaseChannel: payload.context.releaseChannel });
    return Response.json({ ok: true, value: values[proof] });
  } };
  const releaseChannels = ["preview", "prod"] as const;
  for (const [index, [proof, value]] of Object.entries(values).entries()) {
    const output = await completePublicDocumentEnrollment(shared.clone(), new Request(url, {
      headers: { Cookie: `suncoast_browser_subscription_proof=${proof}` },
    }), releaseChannels[index], binding);
    const text = await output.text();
    const expected = encodeURIComponent(JSON.stringify(value));
    assert.equal(text.split(expected).length - 1, 2);
    assert.ok(!text.includes(ENCODED_BROWSER_ENROLLMENT_SLOT));
    assert.ok(!text.includes("<script>alert(1)</script>"));
    for (const header of ["Cache-Control", "CDN-Cache-Control", "Cloudflare-CDN-Cache-Control"]) {
      assert.equal(output.headers.get(header), "no-store");
    }
    assert.equal(output.headers.get(SHARED_HTML_ENROLLMENT_HEADER), null);
  }
  const anonymous = await completePublicDocumentEnrollment(shared.clone(), new Request(url), "prod", binding);
  const anonymousBody = await anonymous.text();
  assert.ok(!anonymousBody.includes(ENCODED_BROWSER_ENROLLMENT_SLOT));
  assert.ok(!anonymousBody.includes("subscriber"));
  assert.deepEqual(calls, Object.keys(values).map((proof, index) => ({ proof, releaseChannel: releaseChannels[index] })));
  assert.equal(await shared.text(), sharedBody);
});

test("short preview policies get the edge background window without changing freshness or stale-on-error", async () => {
  const body = '<div id="cms-root" data-content-hash="v1-fixture"><h1>Public page</h1></div>';
  for (const [path, maxAge, stale] of [["/about", 30, 120], ["/products/signal", 60, 300]] as const) {
    const policy = `public, max-age=${maxAge}, stale-while-revalidate=${stale}, stale-if-error=${stale}`;
    const response = html(body, { headers: { "CDN-Cache-Control": policy, "Cloudflare-CDN-Cache-Control": policy } });
    const guarded = await guardPublicHtmlResponse(response, new Request(`https://${host}${path}`), "v1-fixture", 604800);
    const extended = `public, max-age=${maxAge}, stale-while-revalidate=604800, stale-if-error=${stale}`;
    assert.equal(guarded.headers.get("Cache-Control"), "public, max-age=0, must-revalidate");
    assert.equal(guarded.headers.get("Cloudflare-CDN-Cache-Control"), extended);
    assert.equal(guarded.headers.get("CDN-Cache-Control"), extended);
    assert.match(await guarded.text(), /Public page/);
  }
});

test("the minimum keeps disabled, absent, already-long, and locally disabled background policies intact", async () => {
  const body = "<p>Status generated: 2026-12-26T12:00:00Z</p>";
  const request = new Request(`https://${host}/status`);
  for (const [policy, floor] of [
    ["public, max-age=60, stale-while-revalidate=0, stale-if-error=120", 604800],
    ["public, max-age=60, stale-if-error=120", 604800],
    [edgePolicy, 604800],
    ["public, max-age=60, stale-while-revalidate=120, stale-if-error=120", 0],
  ] as const) {
    const guarded = await guardPublicHtmlResponse(html(body, { headers: { "Cloudflare-CDN-Cache-Control": policy } }), request, undefined, floor);
    assert.equal(guarded.headers.get("Cloudflare-CDN-Cache-Control"), policy);
  }
});

test("fallbacks, cookie-bearing responses, errors, and explicit opt-outs are not stored", async () => {
  const body = "<p>Status generated: 2026-12-26T12:00:00Z</p>";
  const request = new Request(`https://${host}/status`);
  for (const response of [
    html("Current status is temporarily unavailable."),
    html(body, { headers: { "Set-Cookie": "example=fixture" } }),
    html(body, { status: 503 }),
    html(body, { headers: { "Cloudflare-CDN-Cache-Control": "no-store" } }),
    html(body, { headers: { "Cloudflare-CDN-Cache-Control": "public, max-age=0, stale-while-revalidate=120" } }),
    html(body, { headers: { "Cache-Control": "private" } }),
  ]) {
    const output = await guardPublicHtmlResponse(response, request, undefined, 604800);
    assert.equal(output.headers.get("Cache-Control"), "no-store");
    assert.equal(output.headers.get("CDN-Cache-Control"), "no-store");
    assert.equal(output.headers.get("Cloudflare-CDN-Cache-Control"), "no-store");
    await output.text();
  }
});

test("an incomplete refresh is an edge error while the cold browser sees the shell fallback", async () => {
  const request = new Request(`https://${host}/status`);
  const response = await guardPublicHtmlResponse(html("Current status is temporarily unavailable."), request);
  assert.equal(response.status, 503);
  const browserResponse = restorePublicHtmlFallback(response);
  assert.equal(browserResponse.status, 200);
  assert.equal(browserResponse.headers.get("Cache-Control"), "no-store");
  assert.equal(browserResponse.headers.has("X-Suncoast-Incomplete-Public-Render"), false);
  assert.match(await browserResponse.text(), /temporarily unavailable/);
});

test("a recent successful render counts for scheduled warming, but stale or unstamped HTML does not", async () => {
  const request = new Request(`https://${host}/status`);
  const body = "<p>Status generated: 2026-12-26T12:00:00Z</p>";
  const unstamped = html(body);
  assert.equal(hasRecentPublicHtmlRender(unstamped, 0), false);
  const renderStarted = Date.now();
  const guarded = await guardPublicHtmlResponse(unstamped, request);
  assert.equal(hasRecentPublicHtmlRender(guarded, renderStarted), true);
  assert.equal(hasRecentPublicHtmlRender(guarded, Date.now() + 60_000), false);
  const stale = new Response(guarded.body, { headers: guarded.headers });
  stale.headers.set("CF-Cache-Status", "STALE");
  assert.equal(hasRecentPublicHtmlRender(stale, renderStarted), false);
  await stale.body?.cancel();
});

test("a failed request-time template cannot replace the last complete public document", async () => {
  const request = new Request(`https://${host}/products`);
  const body = '<div id="cms-root" data-cms-template-render-failed="true" data-content-hash="v1-fixture"><h1>Products</h1></div>';
  const guarded = await guardPublicHtmlResponse(html(body), request, "v1-fixture");
  assert.equal(guarded.status, 503);
  assert.equal(guarded.headers.get("Cloudflare-CDN-Cache-Control"), "no-store");
  assert.equal(hasRecentPublicHtmlRender(guarded, 0), false);
  const browser = restorePublicHtmlFallback(guarded);
  assert.equal(browser.status, 200);
  assert.match(await browser.text(), /Products/);
});

test("a scheduled public snapshot is shared across requests while preserving CSP and the private enrollment slot", async () => {
  const rows = new Map<string, { body: string; headers: string; renderedAt: number }>();
  const db = {
    prepare(query: string) {
      const statement = (values: unknown[] = []) => ({
        bind: (...bound: unknown[]) => statement(bound),
        async first() {
          const [key, minimum] = values as [string, number];
          const row = rows.get(key);
          return row && row.renderedAt >= minimum ? row : null;
        },
        async run() {
          if (query.includes("INSERT INTO")) {
            const [key, body, headers, renderedAt] = values as [string, string, string, number];
            if (!rows.has(key) || rows.get(key)!.renderedAt < renderedAt) {
              rows.set(key, { body, headers, renderedAt });
            }
          }
        },
      });
      return statement();
    },
  } as unknown as D1Database;
  const env = { CACHE: db, APP_BUILD_VERSION: "deployed-build" };
  const request = new Request(`https://${host}/updates`);
  const scope = { host, language: "en", revision: "v1-fixture" };
  const now = Date.now();
  const csp = "script-src 'nonce-fixture'; require-trusted-types-for 'script'";
  const markup = `<a href="/updates/published">Published update</a><div>${ENCODED_BROWSER_ENROLLMENT_SLOT}</div>`;
  await preparePublicHtmlSnapshots(db);
  const origin = await guardPublicHtmlResponse(html(markup, {
    headers: { "Content-Security-Policy": csp, "Content-Length": "20" },
  }), request, scope.revision);
  assert.equal(await writePublicHtmlSnapshot(env, request, scope, origin, now), true);

  const shared = await readPublicHtmlSnapshot(env, request, scope, now);
  assert(shared);
  assert.equal(shared.headers.get("Content-Security-Policy"), csp);
  assert.equal(shared.headers.get("Content-Length"), null);
  assert.match(await shared.clone().text(), new RegExp(ENCODED_BROWSER_ENROLLMENT_SLOT));
  const anonymous = await completePublicDocumentEnrollment(shared, request, "preview");
  assert.equal(anonymous.headers.get("Cache-Control"), "no-store");
  assert.ok(!(await anonymous.text()).includes(ENCODED_BROWSER_ENROLLMENT_SLOT));

  const incomplete = await guardPublicHtmlResponse(html("<h1>Updates</h1>"), request, scope.revision);
  assert.equal(await writePublicHtmlSnapshot(env, request, scope, incomplete, now), false);
  assert.equal(await writePublicHtmlSnapshot(env, request, scope, anonymous, now), false);
  assert.equal(await readPublicHtmlSnapshot(env, request, { ...scope, revision: "next" }, now), undefined);
  assert.equal(await readPublicHtmlSnapshot(env, request, { ...scope, language: "de" }, now), undefined);
  assert.equal(await readPublicHtmlSnapshot({ ...env, APP_BUILD_VERSION: "next" }, request, scope, now), undefined);
  assert.equal(await readPublicHtmlSnapshot(env, new Request(request.url + "?category=product"), scope, now), undefined);
  assert.equal(await readPublicHtmlSnapshot(env, request, scope, Date.now() + 1000), undefined);
  assert.equal(rows.size, 1);
});
