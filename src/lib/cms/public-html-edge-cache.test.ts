import assert from "node:assert/strict";
import test from "node:test";
import {
  guardPublicHtmlResponse,
  preparePublicHtmlCacheRequest,
  restorePublicHtmlFallback,
} from "../../../cloudflare-worker/public-html-edge-cache";
import type { D1Database } from "./directus/types";

const host = "www-preview.suncoast.systems";
const publicMetadata = {
  pageCacheEnabled: 1,
  pageCacheCdnMaxAgeSeconds: 60,
  forceLoginForPageAccess: 0,
  contentHash: "v1-fixture",
};

function bindings(row: Record<string, unknown> | null = publicMetadata) {
  const keys: string[] = [];
  const db = {
    prepare() {
      return {
        bind(key: string) {
          keys.push(key);
          return this;
        },
        async first() {
          return row;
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
  };
}

test("the gateway canonicalizes public HTML and keys it by language and CMS revision", async () => {
  const { env, keys } = bindings();
  const request = new Request(`https://${host}/updates`, {
    headers: { Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9", "X-Arbitrary": "value" },
  });
  const result = await preparePublicHtmlCacheRequest(request, env);
  assert.deepEqual(result?.props, { host, revision: publicMetadata.contentHash });
  assert.deepEqual(Object.fromEntries(result!.request.headers), { accept: "text/html", "accept-language": "en" });
  assert.match(keys[0], /:external:preview:updates:en$/);
});

test("private, non-document, and out-of-scope requests skip the cache lookup", async () => {
  const { env, keys } = bindings();
  const options: [string, RequestInit?][] = [
    ["/updates", { headers: { Cookie: "suncoast_browser_subscription_proof=fixture" } }],
    ["/updates", { headers: { Authorization: "Bearer fixture" } }],
    ["/status", { headers: { "Cf-Access-Jwt-Assertion": "fixture" } }],
    ["/updates", { headers: { RSC: "1" } }],
    ["/updates", { headers: { Accept: "text/markdown" } }],
    ["/updates", { headers: { Range: "bytes=0-40" } }],
    ["/updates", { method: "HEAD" }],
    ["/updates?category=company"],
    ["/api/notifications/browser-subscriptions"],
    ["/updates/news/extra"],
  ];
  for (const [path, init] of options) {
    assert.equal(await preparePublicHtmlCacheRequest(new Request(`https://${host}${path}`, init), env), undefined);
  }
  assert.equal(await preparePublicHtmlCacheRequest(new Request("https://other.example/status"), env), undefined);
  assert.equal(await preparePublicHtmlCacheRequest(new Request(`https://${host}/status`), {
    ...env, DIRECTUS_CONTENT_RELEASE_CHANNEL: "prod",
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
      new Request(`https://${host}/status`), bindings(metadata).env,
    ), undefined);
  }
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

test("fallbacks, cookie-bearing responses, errors, and explicit opt-outs are not stored", async () => {
  const body = "<p>Status generated: 2026-12-26T12:00:00Z</p>";
  const request = new Request(`https://${host}/status`);
  for (const response of [
    html("Current status is temporarily unavailable."),
    html(body, { headers: { "Set-Cookie": "example=fixture" } }),
    html(body, { status: 503 }),
    html(body, { headers: { "Cloudflare-CDN-Cache-Control": "no-store" } }),
    html(body, { headers: { "Cache-Control": "private" } }),
  ]) {
    const output = await guardPublicHtmlResponse(response, request);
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
