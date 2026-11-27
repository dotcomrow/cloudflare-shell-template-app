import assert from "node:assert/strict";
import test from "node:test";
import { renderDefaultPageHtml } from "./render";

test("renders a stable module instance id from the durable CMS section id", () => {
  const section = {
    id: "research-main",
    slot: "main",
    module_key: "mfe-research-intelligence",
    props_json: { initialView: "overview" },
  };

  const first = renderDefaultPageHtml(null, [section]);
  const second = renderDefaultPageHtml(null, [section]);

  assert.match(first, /data-shell-module-instance-id="cms-section:research-main"/);
  assert.equal(second, first);
});

test("uses a deterministic module and slot identity when a legacy section has no id", () => {
  const html = renderDefaultPageHtml(null, [{
    slot: "main",
    module_key: "mfe-research-intelligence",
  }]);

  assert.match(html, /data-shell-module-instance-id="cms-module:mfe-research-intelligence:main"/);
});
