import assert from "node:assert/strict";
import test from "node:test";
import { buildShellHttpTargetUrl, resolveShellHttpTargetBindings } from "./shell-http-target-bindings";

test("resolves only declared same-origin named targets", () => {
  const resolved = resolveShellHttpTargetBindings({
    targets: ["orders", "metrics", "unbound"],
    targetBindings: {
      orders: "/api/orders/",
      metrics: { baseUrl: "/metrics", credentialMode: "platform-graphql" },
      hidden: "/api/hidden",
    },
  });
  assert.deepEqual(resolved, {
    targets: { orders: "/api/orders", metrics: "/metrics" },
    credentialModes: { orders: "session", metrics: "platform-graphql" },
  });
});

test("rejects cross-origin, protocol-relative, malformed, and reserved bindings", () => {
  const resolved = resolveShellHttpTargetBindings({
    targets: ["external", "protocol-relative", "query", "reserved", "valid"],
    targetBindings: {
      external: "https://example.test/api",
      "protocol-relative": "//example.test/api",
      query: "/api?token=unsafe",
      reserved: "/replacement",
      valid: { base_url: "/safe", credential_mode: "session-then-platform-graphql" },
    },
  }, new Set(["reserved"]));
  assert.deepEqual(resolved, {
    targets: { valid: "/safe" },
    credentialModes: { valid: "session-then-platform-graphql" },
  });
});

test("falls back to the session credential mode for unknown modes", () => {
  const resolved = resolveShellHttpTargetBindings({
    targets: ["service"],
    targetBindings: { service: { baseUrl: "/service", credentialMode: "custom-secret" } },
  });
  assert.equal(resolved.credentialModes.service, "session");
});

test("joins same-origin base paths without dropping the application prefix", () => {
  assert.equal(
    buildShellHttpTargetUrl("/research", "/v1/workspaces", { limit: 25, archived: false }, "https://research.suncoast.systems"),
    "https://research.suncoast.systems/research/v1/workspaces?limit=25&archived=false",
  );
});

test("continues to support absolute core targets", () => {
  assert.equal(
    buildShellHttpTargetUrl("https://registry.suncoast.systems/api", "modules/current", undefined, "https://research.suncoast.systems"),
    "https://registry.suncoast.systems/api/modules/current",
  );
});
