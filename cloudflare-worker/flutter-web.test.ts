import assert from "node:assert/strict";
import test from "node:test";

import { serveFlutterWeb } from "./flutter-web";

const preview = "https://preview.example.org";
const gateway = "https://login.example.org";
const handle = (request: Request, assets: Parameters<typeof serveFlutterWeb>[1]) =>
  serveFlutterWeb(request, assets, preview, gateway);
const unexpectedAsset = {
  fetch: async () => { throw new Error("Unexpected asset request"); },
};

test("reserves the Flutter path only for deployments that stage web assets", async () => {
  assert.equal(await serveFlutterWeb(new Request(preview + "/flutter/"), unexpectedAsset, undefined, gateway), null);
  for (const url of [preview + "/", preview + "/flutter-help"]) {
    assert.equal(await handle(new Request(url), unexpectedAsset), null);
  }
  const alias = await handle(new Request("https://production.example.org/flutter/"), unexpectedAsset);
  assert.equal(alias?.status, 404);
  const result = await handle(new Request(preview + "/flutter/", { method: "POST" }), unexpectedAsset);
  assert.equal(result?.status, 405);
  assert.equal(result?.headers.get("Allow"), "GET, HEAD");
});

test("canonicalizes the callback path and serves HTML without forwarding the login code", async () => {
  const callback = "gateway_code=fixture-code&native_state=fixture-state";
  const redirect = await handle(new Request(preview + "/flutter?" + callback), unexpectedAsset);
  assert.equal(redirect?.status, 308);
  assert.equal(redirect?.headers.get("Location"), "/flutter/?" + callback);
  assert.equal(redirect?.headers.get("Cache-Control"), "no-store");

  const result = await handle(new Request(preview + "/flutter/?" + callback, {
    headers: { Cookie: "session=fixture" },
  }), {
    fetch: async (request) => {
      assert.equal(request.url, preview + "/flutter/");
      assert.equal(request.headers.get("Cookie"), null);
      return new Response("<html></html>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
    },
  });
  assert.equal(result?.status, 200);
  assert.equal(result?.headers.get("Cache-Control"), "no-store");
  assert.equal(result?.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(result?.headers.get("X-Robots-Tag"), "noindex");
  assert.match(result?.headers.get("Content-Security-Policy") ?? "", /require-trusted-types-for 'script'/);
});

test("preserves asset types and requires revalidation for stable filenames", async () => {
  const assetUrl = preview + "/flutter/canvaskit/canvaskit.wasm";
  const result = await handle(new Request(assetUrl, { method: "HEAD" }), {
    fetch: async (request) => {
      assert.equal(request.url, assetUrl);
      assert.equal(request.method, "HEAD");
      return new Response(null, { headers: { "Content-Type": "application/wasm" } });
    },
  });
  assert.equal(result?.status, 200);
  assert.equal(result?.headers.get("Content-Type"), "application/wasm");
  assert.equal(result?.headers.get("Cache-Control"), "no-cache");
});

test("applies the configured production origin and gateway to the page security policy", async () => {
  const app = "https://other-app.example.net";
  const login = "https://auth.example.net";
  const result = await serveFlutterWeb(new Request(app + "/flutter/"), {
    fetch: async () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } }),
  }, app, login);
  assert.equal(result?.status, 200);
  assert.match(result?.headers.get("Content-Security-Policy") ?? "",
    /connect-src 'self' https:\/\/auth\.example\.net wss:\/\/other-app\.example\.net /);
});
