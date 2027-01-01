import assert from "node:assert/strict";
import test from "node:test";
import worker from "./channel-talk-frame.mjs";

const widget = "https://website-support.account.workers.dev";
const env = {
  WEBSITE_ORIGIN: "https://www.example.com",
  CHANNEL_TALK_PLUGIN_KEY: "4da3b728-31c8-455c-953e-b403635495eb",
};

test("only the configured website can frame the anonymous chat", async () => {
  const response = worker.fetch(new Request(`${widget}/?pluginKey=ignored`), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const csp = response.headers.get("Content-Security-Policy");
  assert.match(csp, /(?:^|; )frame-ancestors https:\/\/www\.example\.com(?:;|$)/);
  const html = await response.text();
  const nonce = /'nonce-([a-f0-9]+)'/.exec(csp)[1];
  assert.ok(html.includes(`<script nonce="${nonce}">`));
  assert.ok(html.includes(env.CHANNEL_TALK_PLUGIN_KEY));
  assert.match(html, /https:\/\/cdn\.channel\.io\/plugin\/ch-plugin-web\.js/);
  assert.doesNotMatch(html, /memberId|mobileNumber|landlineNumber|ignored/);
});

test("frame requests fail closed without valid configuration", () => {
  for (const invalid of [{}, { ...env, WEBSITE_ORIGIN: `${env.WEBSITE_ORIGIN}/pages` },
    { ...env, WEBSITE_ORIGIN: "https://preview.example.com;" },
    { ...env, CHANNEL_TALK_PLUGIN_KEY: "invalid" }]) {
    assert.equal(worker.fetch(new Request(widget), invalid).status, 404);
  }
  assert.equal(worker.fetch(new Request(`${widget}/other`), env).status, 404);
  assert.equal(worker.fetch(new Request(widget, { method: "POST" }), env).status, 404);
  assert.equal(worker.fetch(new Request(widget, { method: "HEAD" }), env).body, null);
});
