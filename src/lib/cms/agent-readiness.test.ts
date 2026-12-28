import assert from "node:assert/strict";
import test from "node:test";
import { wantsAgentMarkdown } from "./agent-markdown-negotiation";
import { publicHtmlToMarkdown } from "./agent-markdown";
import { resolvePublicCmsDiscovery } from "./public-ard-catalog";
import { listPublicCmsDiscoveryEntries } from "./public-cms-functions";
import { servePublicApiDiscovery } from "./public-api-catalog";
import { serveLlmsTxt } from "./llms-txt";
import { rejectMcpMethod, servePublicMcp } from "./public-mcp";
import { publicMcpTools } from "./public-mcp-tools";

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

test("llms.txt describes the current app and omits external, reserved and private routes", async () => {
  const read = (url: URL) => resolvePublicCmsDiscovery(
    url, async () => ({ siteKey: "external" }), listPublicCmsDiscoveryEntries(), async () => [
      ...pages,
      { slug: "roadmap", path: "/roadmap", title: "Roadmap\n## fake heading" },
      { slug: "hidden", path: "/hidden", canonicalUrl: "https://unrelated.example.test/" },
      { slug: "private-api", path: "/api/private-api" },
    ],
  );
  const request = new Request(`${origin}/llms.txt`);
  const result = await serveLlmsTxt(request, read);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("content-type"), "text/plain; charset=utf-8");
  const content = await result.text();
  assert.match(content, /^# Example Studio\n/);
  assert.match(content, /https:\/\/preview\.example\.test\/mcp/);
  assert.match(content, /\/api\/cms\/functions\/cms_updates/);
  assert.doesNotMatch(content, /\n## fake heading|unrelated|hidden|private-api/);

  const internal = await serveLlmsTxt(request, url => resolvePublicCmsDiscovery(
    url, async () => ({ siteKey: "internal" }), listPublicCmsDiscoveryEntries(),
    async () => assert.fail("Internal pages must not be loaded"),
  ));
  assert.equal(await internal.text(), "# preview.example.test\n");
});

type McpTestResponse = {
  error: { code: number };
  result: {
    protocolVersion: string;
    supportedVersions: string[];
    tools: Array<{ name: string }>;
    structuredContent: unknown;
  };
};

async function mcpResult(response: Response): Promise<McpTestResponse> {
  return await response.json() as McpTestResponse;
}

function mcpRequest(input: object, overrides: HeadersInit = {}): Request {
  return new Request(`${origin}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...overrides,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...input }),
  });
}

function readToolsFor(siteKey: string) {
  return (url: URL) => resolvePublicCmsDiscovery(
    url, async () => ({ siteKey }), listPublicCmsDiscoveryEntries(), async () => pages,
  );
}

test("MCP derives each app's tool list from public pages and the scoped API registry", async () => {
  const init = await servePublicMcp(mcpRequest({
    method: "initialize", params: { protocolVersion: "2025-11-25" },
  }), readToolsFor("external"));
  assert.equal((await mcpResult(init)).result.protocolVersion, "2025-11-25");
  const list = () => mcpRequest({ method: "tools/list" });
  const website = await servePublicMcp(list(), readToolsFor("external"));
  assert.equal(website.headers.get("cache-control"), "no-store");
  assert.deepEqual((await mcpResult(website)).result.tools.map(entry => entry.name),
    ["cms_updates", "list_public_pages", "read_public_page"]);
  const otherApp = await servePublicMcp(list(), readToolsFor("research"));
  assert.deepEqual((await mcpResult(otherApp)).result.tools.map(entry => entry.name),
    ["list_public_pages", "read_public_page"]);
  const internal = await servePublicMcp(list(), readToolsFor("internal"));
  assert.equal(internal.status, 404);
});

test("MCP dispatches reviewed calls with typed arguments and without caller credentials", async () => {
  let calls = 0;
  const tools: typeof publicMcpTools = (discovery, url) => publicMcpTools(
    discovery, url, async () => "# Updates", async (request, name) => {
      calls += 1;
      assert.equal(name, "cms_updates");
      assert.equal(request.headers.has("authorization"), false);
      assert.equal(request.headers.has("cookie"), false);
      assert.deepEqual([...new URL(request.url).searchParams], [["tag", "release"], ["tag", "platform"], ["limit", "4"]]);
      return Response.json({ ok: true, items: [{ title: "Public release" }] });
    },
  );
  const request = (name: string, args: Record<string, unknown>) => mcpRequest({
    method: "tools/call", params: { name, arguments: args },
  }, { authorization: "Bearer test", cookie: "session=local-fixture" });
  const reply = await servePublicMcp(request("cms_updates", { tag: ["release", "platform"], limit: 4 }), readToolsFor("external"), tools);
  assert.deepEqual((await mcpResult(reply)).result.structuredContent, { ok: true, items: [{ title: "Public release" }] });
  for (const blocked of [
    request("cms_updates", { action: "different_action" }),
    request("cms_updates", { site_key: "research" }),
    request("cms_updates", { release_channel: "prod" }),
    request("cms_updates", { limit: "4" }),
    request("read_public_page", { path: "/private" }),
    request("read_public_page", { path: "https://unrelated.example.test/" }),
  ]) {
    const response = await servePublicMcp(blocked, readToolsFor("external"), tools);
    assert.equal((await mcpResult(response)).error.code, -32602);
  }
  assert.equal(calls, 1);
});

test("MCP checks origin, request size, and protocol header agreement before app discovery", async () => {
  const noDiscovery = async () => assert.fail("Rejected requests must not load app discovery");
  const originDenied = await servePublicMcp(
    mcpRequest({ method: "tools/list" }, { origin: "https://unrelated.example.test" }), noDiscovery,
  );
  assert.equal(originDenied.status, 403);
  assert.equal(rejectMcpMethod(new Request(`${origin}/mcp`)).status, 405);
  const tooLarge = await servePublicMcp(mcpRequest({ method: "ping", params: { padding: "x".repeat(17000) } }), noDiscovery);
  assert.equal(tooLarge.status, 413);
  const params = {
    _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  };
  const modern = (method: string) => mcpRequest({ method: "server/discover", params },
    { "mcp-protocol-version": "2026-07-28", "mcp-method": method });
  const mismatch = await servePublicMcp(modern("tools/list"), noDiscovery);
  assert.equal(mismatch.status, 400);
  assert.equal((await mcpResult(mismatch)).error.code, -32020);
  const valid = await servePublicMcp(modern("server/discover"), readToolsFor("external"));
  assert.ok((await mcpResult(valid)).result.supportedVersions.includes("2026-07-28"));
});
