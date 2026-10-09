import assert from "node:assert/strict";
import test from "node:test";
import { renderCmsHandlebarsTemplate } from "./directus";

const pagination = {
  total: 23,
  count: 5,
  limit: 5,
  offset: 5,
};

function render(template: string): string {
  return renderCmsHandlebarsTemplate(template, { pagination });
}

test("renders pagination arithmetic helpers", () => {
  assert.equal(render("{{add pagination.offset pagination.count}}"), "10");
  assert.equal(render("{{divide pagination.total pagination.limit}}"), "4.6");
  assert.equal(render("{{ceil (divide pagination.total pagination.limit)}}"), "5");
});

test("supports gt and gte as inline and conditional helpers", () => {
  assert.equal(render("{{gt pagination.total pagination.limit}}"), "true");
  assert.equal(render("{{gte pagination.count pagination.limit}}"), "true");
  assert.equal(
    render("{{#if (gt (ceil (divide pagination.total pagination.limit)) 1)}}pages{{else}}single{{/if}}"),
    "pages",
  );
  assert.equal(
    render("{{#if (gte pagination.offset pagination.total)}}end{{else}}more{{/if}}"),
    "more",
  );
});

test("returns an empty value for invalid arithmetic", () => {
  assert.equal(render("{{divide pagination.total 0}}"), "");
  assert.equal(render("{{ceil missing.value}}"), "");
});
