import assert from "node:assert/strict";
import test from "node:test";
import { wantsAgentMarkdown } from "./agent-markdown-negotiation";
import { publicHtmlToMarkdown } from "./agent-markdown";
import { resolvePublicCmsDiscovery } from "./public-ard-catalog";
import { listPublicCmsDiscoveryEntries } from "./public-cms-functions";
import { servePublicApiDiscovery } from "./public-api-catalog";

const origin = "https://preview.example.test";
const pages = [
  { slug: "home", path: "/", title: "Example Studio" },
  { slug: "updates", path: "/updates" },
];

test("requires an explicit Markdown preference and honors HTML preference and q=0", () => {
  assert.equal(wantsAgentMarkdown("text/markdown"), true);
  assert.equal(wantsAgentMarkdown("text/html;q=0.5, text/markdown;q=0.8"), true);
  assert.equal(wantsAgentMarkdown("text/html, text/markdown;q=0.8"), false);
  assert.equal(wantsAgentMarkdown("text/markdown;q=0, */*"), false);
  assert.equal(wantsAgentMarkdown("text/*"), false);
  assert.equal(wantsAgentMarkdown(null), false);
});

test("Markdown keeps content and links, excluding scripts, controls and private state slots", () => {
  const rendered = publicHtmlToMarkdown(`
    <nav>Navigation marker</nav>
    <h1>Public heading</h1><a href="/updates">Read the release</a>
    <form><label>Form marker</label></form><script>Script marker</script>
    <section data-cms-module-key="mfe-generic-remote">Module marker</section>
    <p hidden>Hidden marker</p>
    <a href="mailto:example@example.test">Email address</a>
  `, new URL(origin));
  assert.match(rendered, /^# Public heading/);
  assert.ok(rendered.includes(`[Read the release](<${origin}/updates>)`));
  assert.ok(rendered.includes("Email address"));
  assert.doesNotMatch(rendered, /marker|mailto:/);
});

test("catalog links to the OpenAPI operation for the registered public API", async () => {
  const read = (url: URL) => resolvePublicCmsDiscovery(
    url, async () => ({ siteKey: "external" }), listPublicCmsDiscoveryEntries(), async () => pages,
  );
  const linkset = await servePublicApiDiscovery(new Request(`${origin}/.well-known/api-catalog`), "linkset", read);
  const apiUrl = `${origin}/api/cms/functions/cms_updates`;
  assert.equal(linkset.status, 200);
  assert.match(linkset.headers.get("content-type") ?? "", /^application\/linkset\+json/);
  assert.match(linkset.headers.get("link") ?? "", /rel="api-catalog"/);
  const catalog = await linkset.json() as {
    linkset: [{ item: { href: string }[] }, { "service-desc": { href: string }[] }];
  };
  assert.equal(catalog.linkset[0].item[0].href, apiUrl);
  const specUrl = catalog.linkset[1]["service-desc"][0].href;
  const spec = await servePublicApiDiscovery(new Request(specUrl), "openapi", read);
  assert.equal(spec.status, 200);
  const document = await spec.json() as { paths: Record<string, { get: { operationId: string } }> };
  assert.equal(document.paths["/api/cms/functions/cms_updates"].get.operationId, "listPublishedUpdates");
});

test("protected apps and apps without an eligible public page publish no API catalog", async () => {
  const request = new Request(`${origin}/.well-known/api-catalog`);
  for (const [siteKey, publishedPages] of [["internal", pages], ["external", pages.slice(0, 1)]] as const) {
    const result = await servePublicApiDiscovery(request, "linkset", url => resolvePublicCmsDiscovery(
      url, async () => ({ siteKey }), listPublicCmsDiscoveryEntries(), async () => publishedPages,
    ));
    assert.equal(result.status, 404);
  }
});
