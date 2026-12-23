import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";

test("forwards native replay through the configured OpenObserve intake", async (context) => {
  process.env.APP_LOG_OPENOBSERVE_SITE = "https://intake.example.test";
  process.env.APP_LOG_OPENOBSERVE_CLIENT_TOKEN = "shell-replay-test-token";
  process.env.APP_LOG_OPENOBSERVE_ORGANIZATION_IDENTIFIER = "test-org";
  const { handleRumEventsRequest } = await import("./handler");

  const forwarded: Request[] = [];
  context.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    forwarded.push(new Request(input, init));
    return new Response(null, { status: 202 });
  });

  const forward = async (path: string, origin: string, key?: string) => {
    const url = new URL("https://app.example.test/api/log/events/v1/rum");
    url.searchParams.set("o2forward", path);
    url.searchParams.set("o2-evp-origin", origin);
    url.searchParams.set("o2site", "https://unused.suncoast.systems");
    if (key) url.searchParams.set("o2-api-key", key);
    const body = new FormData();
    body.set("event", "{}");
    body.set("segment", new Blob(["segment"]), "segment");
    const response = await handleRumEventsRequest(new NextRequest(url, { method: "POST", body }));
    assert.equal(response.status, 202);
    const request = forwarded.shift();
    assert.ok(request);
    return request;
  };

  const nativeReplay = await forward("/rum/v1/default/replay", "suncoast-flutter");
  const nativeUrl = new URL(nativeReplay.url);
  assert.equal(nativeUrl.origin, "https://intake.example.test");
  assert.equal(nativeUrl.pathname, "/rum/v1/test-org/replay");
  assert.equal(nativeUrl.searchParams.get("o2-api-key"), "shell-replay-test-token");
  assert.equal(nativeReplay.redirect, "error");
  const forwardedForm = await nativeReplay.formData();
  assert.equal(forwardedForm.get("event"), "{}");
  assert.equal(await (forwardedForm.get("segment") as File).text(), "segment");

  const browserReplay = await forward("/rum/v1/default/replay", "browser", "browser-test-token");
  assert.equal(new URL(browserReplay.url).searchParams.get("o2-api-key"), "browser-test-token");
  const otherTrack = await forward("/rum/v1/default/logs", "suncoast-flutter");
  assert.equal(new URL(otherTrack.url).searchParams.get("o2-api-key"), null);
  const otherOrg = await forward("/rum/v1/other/replay", "suncoast-flutter");
  assert.equal(new URL(otherOrg.url).searchParams.get("o2-api-key"), null);
});
