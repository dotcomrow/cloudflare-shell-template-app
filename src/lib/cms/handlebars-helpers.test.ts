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

test("formats CMS date-only values without timezone day shifts", () => {
  assert.equal(
    renderCmsHandlebarsTemplate(
      '{{formatDate published_at "MMMM D, YYYY"}}',
      { published_at: "2026-10-09" },
    ),
    "October 9, 2026",
  );
  assert.equal(
    renderCmsHandlebarsTemplate(
      '{{formatDate published_at "MMM DD, YY"}}',
      { published_at: "2026-01-02" },
    ),
    "Jan 02, 26",
  );
});

test("returns an empty value for invalid dates and formats", () => {
  assert.equal(
    renderCmsHandlebarsTemplate('{{formatDate published_at "MMMM D, YYYY"}}', {
      published_at: "2026-02-30",
    }),
    "",
  );
  assert.equal(
    renderCmsHandlebarsTemplate("{{formatDate published_at missing.format}}", {
      published_at: "2026-10-09",
    }),
    "",
  );
});

test("supports article block helpers and nested subexpressions", () => {
  const article = {
    category_key: "product",
    anchor: "details",
    heading: "Details",
    callout_title: "Important",
    callout_text: "Read this",
    sections: [
      { sort: 30, heading: "Third" },
      { sort: 10, heading: "First" },
      { sort: 20, heading: "Second" },
    ],
  };
  assert.equal(
    renderCmsHandlebarsTemplate(
      "{{#if (eq category_key \"product\")}}product{{/if}}|"
        + "{{#if (and anchor heading)}}linked{{/if}}|"
        + "{{#if (or callout_title callout_text)}}callout{{/if}}|"
        + "{{#each (sort sections \"sort\")}}{{heading}};{{/each}}",
      article,
    ),
    "product|linked|callout|First;Second;Third;",
  );
});

test("supports with, if, each, and dotted numeric paths for generated system tokens", () => {
  assert.equal(
    renderCmsHandlebarsTemplate(
      "{{#with system.article-detail-ssr-a2ace39afec4.items.0}}"
        + "{{#if title}}{{title}}:{{#each sections}}{{heading}};{{/each}}{{/if}}"
        + "{{else}}missing{{/with}}",
      {},
      {},
      {},
      {
        "article-detail-ssr-a2ace39afec4": {
          items: [{ title: "Article", sections: [{ heading: "Body" }] }],
        },
      },
    ),
    "Article:Body;",
  );
});

test("sort does not mutate CMS response arrays and places missing keys last", () => {
  const sections = [
    { heading: "Unsorted" },
    { sort: 2, heading: "Second" },
    { sort: 1, heading: "First" },
  ];
  assert.equal(
    renderCmsHandlebarsTemplate(
      '{{#each (sort sections "sort")}}{{heading}};{{/each}}',
      { sections },
    ),
    "First;Second;Unsorted;",
  );
  assert.deepEqual(sections.map((section) => section.heading), ["Unsorted", "Second", "First"]);
});
