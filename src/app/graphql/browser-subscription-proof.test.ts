import assert from "node:assert/strict";
import test from "node:test";

import { browserSubscriptionProofHeaderValue } from "./browser-subscription-proof";

test("accepts a bounded base64url browser ownership envelope", () => {
  const value = Buffer.from(JSON.stringify({
    subscriptionId: "subscription-1",
    installationId: "installation-1",
    secret: "a".repeat(64),
  }), "utf8").toString("base64url");
  assert.equal(browserSubscriptionProofHeaderValue(value), value);
});

test("rejects malformed or unbounded browser ownership envelopes", () => {
  assert.equal(browserSubscriptionProofHeaderValue("short"), "");
  assert.equal(browserSubscriptionProofHeaderValue(`${"a".repeat(50)}=`), "");
  assert.equal(browserSubscriptionProofHeaderValue("a".repeat(2049)), "");
});
