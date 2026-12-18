import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildCspNonceBootstrapScript } from "./nonce";

type PolicyRules = {
  createScriptURL(value: string, type: string, sink: string): string | null;
};

test("the preview compatibility policy accepts only specific infrastructure URLs", () => {
  const origin = "https://www-preview.example.test";
  let rules: PolicyRules | undefined;
  const context = {
    location: { origin, href: `${origin}/contact` },
    trustedTypes: {
      createPolicy(name: string, options: PolicyRules) {
        assert.equal(name, "default");
        rules = options;
      },
    },
    URL,
  };
  runInNewContext(buildCspNonceBootstrapScript("test-nonce"), context);
  assert.equal(rules, undefined);

  runInNewContext(buildCspNonceBootstrapScript("test-nonce", true), context);
  assert.ok(rules);
  assert.deepEqual(Object.keys(rules), ["createScriptURL"]);
  const serviceWorker = "ServiceWorkerContainer register";
  const script = "HTMLScriptElement src";
  const cloudflare = "/cdn-cgi/challenge-platform/scripts/precursor/main.js?ray=abcdef";
  assert.equal(rules.createScriptURL("/sw.js", "TrustedScriptURL", serviceWorker), `${origin}/sw.js`);
  const worker = "/openobserve/openobserve-rum-worker.js";
  assert.equal(rules.createScriptURL(worker, "TrustedScriptURL", "Worker constructor"), `${origin}${worker}`);
  assert.equal(rules.createScriptURL(cloudflare, "TrustedScriptURL", script), `${origin}${cloudflare}`);
  assert.equal(rules.createScriptURL("/sw.js", "TrustedScriptURL", script), null);
  assert.equal(rules.createScriptURL(`https://other.example.test${cloudflare}`, "TrustedScriptURL", script), null);
  assert.equal(rules.createScriptURL(`${cloudflare}&extra=1`, "TrustedScriptURL", script), null);
  assert.equal(rules.createScriptURL("/arbitrary.js", "TrustedScriptURL", script), null);
});
