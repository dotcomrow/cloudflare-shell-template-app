import assert from "node:assert/strict";
import test from "node:test";
import { resolveServerRenderedSectionRequestValue } from "./server-rendered-section";

const context = {
  slug: "updates/:slug",
  path: "/updates/my-first-post",
  url: "https://www.example.test/updates/my-first-post",
  query: { preview: "true" },
  params: { slug: "my-first-post" },
};

test("resolves dynamic route parameters in server-render query values", () => {
  assert.deepEqual(resolveServerRenderedSectionRequestValue({
    slug: "{{@root.page.params.slug}}",
    path: "{{@root.request.path}}",
  }, context), {
    slug: "my-first-post",
    path: "/updates/my-first-post",
  });
});

test("resolves dynamic route parameters recursively in POST bodies", () => {
  assert.deepEqual(resolveServerRenderedSectionRequestValue({
    article: { slug: "{{@root.page.params.slug}}" },
    label: "Article: {{@root.page.params.slug}}",
  }, context), {
    article: { slug: "my-first-post" },
    label: "Article: my-first-post",
  });
});
