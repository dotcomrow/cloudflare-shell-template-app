import assert from "node:assert/strict";
import test from "node:test";
import { wantsAgentMarkdown } from "./agent-markdown-negotiation";
import { publicHtmlToMarkdown } from "./agent-markdown";
import { resolvePublicCmsDiscovery, servePublicArdCatalog } from "./public-ard-catalog";
import { listPublicCmsDiscoveryEntries } from "./public-cms-functions";
import { servePublicApiDiscovery } from "./public-api-catalog";
import { serveLlmsTxt } from "./llms-txt";
import { rejectMcpMethod, serveBrowserMcp, servePublicMcp } from "./public-mcp";
import { buildMcpServerCard, MCP_SERVER_CARD_MEDIA_TYPE } from "./mcp-server-card";
import { publicMcpTools } from "./public-mcp-tools";
import { graphqlToolsFromFields } from "./graphql-mcp-tools";
import { readMcpResource, serveMcpResourceMetadata, verifyMcpCaller } from "./graphql-mcp-auth";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { refreshPublicDiscovery, serveCachedPublicDiscovery } from "../../../cloudflare-worker/public-discovery-cache";
import type { D1Database } from "./directus/types";

const origin = "https://preview.example.test";
const pages = [
  { slug: "home", path: "/", title: "Example Studio" },
  { slug: "updates", path: "/updates" },
];

test("public discovery serves a durable snapshot on a cold edge and refreshes it without caching credentials or failures", async () => {
  const rows = new Map<unknown, unknown>();
  const database: D1Database = {
    exec: async () => undefined,
    prepare(sql) {
      let values: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) { values = args; return statement; },
        async first<T>() { return (rows.get(values[0]) ?? null) as T | null; },
        async run() {
          if (!sql.startsWith("INSERT")) return;
          const [key, body, content_type, link, status, fetched_at] = values;
          rows.set(key, { body, content_type, link, status, fetched_at });
        },
      };
      return statement;
    },
  };
  const records = new Map<string, Response>();
  const edge = {
    match: async (key: RequestInfo | URL) => records.get(String(key))?.clone(),
    delete: async (key: RequestInfo | URL) => records.delete(String(key)),
    put: async (key: RequestInfo | URL, response: Response) => { records.set(String(key), response.clone()); },
  };
  let revision = "one";
  let fail = false;
  let invalidOrigin = false;
  const fetchDocument = async (request: Request) => {
    assert.equal(request.headers.get("host"), new URL(origin).host);
    assert.equal(request.headers.get("x-forwarded-host"), new URL(origin).host);
    assert.equal(request.headers.get("x-forwarded-proto"), "https");
    assert.equal(request.headers.has("authorization"), false);
    assert.equal(request.headers.has("cookie"), false);
    assert.equal(new URL(request.url).search, "");
    if (fail) return new Response(null, { status: 503 });
    const catalog = new URL(request.url).pathname === "/.well-known/ard.json";
    return new Response(catalog ? JSON.stringify({ revision }) : `# Discovery ${revision}\n`, {
      headers: {
        "content-type": catalog ? "application/ai-catalog+json" : "text/plain",
        "x-suncoast-discovery-origin": invalidOrigin ? "https://undefined" : origin,
      },
    });
  };
  const env = { CACHE: database, APP_PUBLIC_DISCOVERY_ORIGIN: origin };
  await refreshPublicDiscovery(env, fetchDocument, edge);
  const request = new Request(`${origin}/.well-known/ai-catalog.json?audit=1`, {
    headers: { authorization: "Bearer fixture", cookie: "session=fixture" },
  });
  const work: Promise<unknown>[] = [];
  const serve = (input: Request) => serveCachedPublicDiscovery(input, env, fetchDocument, edge, task => { work.push(task); });
  const first = await serve(request);
  assert.equal(first?.headers.get("x-suncoast-discovery-cache"), "snapshot");
  assert.deepEqual(await first?.json(), { revision: "one" });
  await Promise.all(work);
  assert.equal((await serve(new Request(`${origin}/.well-known/ard.json`)))?.headers.get("x-suncoast-discovery-cache"), "edge");

  revision = "two";
  await refreshPublicDiscovery(env, fetchDocument, edge);
  revision = "bad origin";
  invalidOrigin = true;
  await refreshPublicDiscovery(env, fetchDocument, edge);
  fail = true;
  await refreshPublicDiscovery(env, fetchDocument, edge);
  assert.deepEqual(await (await serve(request))?.json(), { revision: "two" });
  assert.equal(await (await serve(new Request(`${origin}/llms.txt`, { method: "HEAD" })))?.text(), "");
  assert.equal(await serve(new Request(`${origin}/mcp`)), undefined);
  assert.equal(await serve(new Request("https://other.example.test/llms.txt")), undefined);
});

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
      { slug: "roadmap-(beta)", path: "/roadmap-(beta)", title: "Roadmap [Beta]\n## fake heading" },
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
  assert.ok(content.includes(`## Public pages\n\n- [Example Studio](${origin}/)`));
  assert.ok(content.includes(`- [Roadmap &#91;Beta&#93; ## fake heading](${origin}/roadmap-%28beta%29)`));
  assert.match(content, /https:\/\/preview\.example\.test\/mcp/);
  assert.match(content, /\/api\/cms\/functions\/cms_updates/);
  assert.doesNotMatch(content, /\n## fake heading|unrelated|hidden|private-api/);
  for (const line of content.split("\n").filter(line => line.startsWith("- "))) {
    assert.match(line, /^- \[[^[\]]+\]\(https:\/\/[^\s<>()]+\)(?:: .+)?$/);
  }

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

test("generated GraphQL tools require the app binding and pass only validated inputs to the action", async () => {
  const name = "gravitee_research_api_listworkspaces";
  const description = 'managed-by=gravitee-hasura-sync\nsuncoast-mcp-v1:' + JSON.stringify({
    apps: ["research"], title: "List workspaces", description: "Read caller workspaces", method: "GET", jsonQueryParameters: ["filter"],
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        query: { type: "object", additionalProperties: false, properties: { count: { type: "integer", maximum: 50 }, filter: { type: "object" } } },
      },
    },
  });
  const calls: Array<Record<string, unknown> | undefined> = [];
  const execute = async (document: string, variables?: Record<string, unknown>) => {
    assert.equal(document, `mutation McpToolCall($input: json!) { ${name}(input: $input) }`);
    calls.push(variables);
    return { [name]: { workspaces: ["Caller workspace"] } };
  };
  const fields = [{ name, description }, { name: "gravitee_other", description: "no MCP descriptor" }];
  assert.deepEqual(graphqlToolsFromFields(fields, "internal", execute), []);
  const tools = graphqlToolsFromFields(fields, "research", execute);
  assert.equal(tools.length, 1);
  assert.equal(tools[0].readOnly, true);
  await assert.rejects(tools[0].execute({ query: { count: 100 } }));
  await assert.rejects(tools[0].execute({ headers: { Authorization: "caller input" } }));
  assert.deepEqual(await tools[0].execute({ query: { count: 5, filter: { status: { _eq: "running" } } } }), { workspaces: ["Caller workspace"] });
  assert.deepEqual(calls, [{ input: { query: { count: 5, filter: '{"status":{"_eq":"running"}}' } } }]);
});

test("private shell apps advertise their MCP URL and request credentials for the exact resource", async (t) => {
  const values = {
    APP_MCP_RESOURCE_URL: `${origin}/mcp`,
    APP_MCP_APP_KEY: "internal",
    APP_MCP_ISSUER: "https://identity.example.test/realms/internal",
    APP_MCP_JWKS_URL: "https://identity-origin.example.test/realms/internal/protocol/openid-connect/certs",
    APP_MCP_TOKEN_EXCHANGE_URL: "https://managed-origin.example.test/v1/mcp/token-exchange/internal",
    APP_AUTH_APP_SLUG: "internal-preview",
    APP_AUTH_GATEWAY_URL: "https://login.example.test",
  };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const index = await serveLlmsTxt(new Request(`${origin}/llms.txt`), readToolsFor("internal"));
  const discoveryIndex = await index.text();
  assert.match(discoveryIndex, /Sign in to list the tools available to your account/);
  assert.ok(discoveryIndex.includes(`${origin}/mcp/server-card`));
  const catalog = await servePublicArdCatalog(
    new Request(`${origin}/.well-known/ai-catalog.json`),
    async () => ({ siteKey: "internal" }), listPublicCmsDiscoveryEntries(), async () => pages,
  );
  assert.deepEqual((await catalog.json() as { entries: { url: string; type: string }[] }).entries.map(
    ({ url, type }) => ({ url, type }),
  ), [{ url: `${origin}/mcp/server-card`, type: MCP_SERVER_CARD_MEDIA_TYPE }]);
  const card = buildMcpServerCard(new URL(origin));
  assert.equal(card.name, "test.example.preview/mcp");
  assert.ok(card.remotes[0].supportedProtocolVersions.includes("2025-11-25"));
  assert.equal(card.remotes[0].url, `${origin}/mcp`);
  assert.equal(Object.hasOwn(card, "tools"), false);
  const request = mcpRequest({ method: "tools/list" });
  const challenge = await servePublicMcp(request, readToolsFor("internal"));
  assert.equal(challenge.status, 401);
  assert.match(challenge.headers.get("www-authenticate") ?? "", /scope="mcp:internal-preview"/);
  assert.equal(challenge.headers.get("cache-control"), "no-store");
  assert.equal(readMcpResource(request)?.jwksUrl.href, values.APP_MCP_JWKS_URL);
  assert.equal(readMcpResource(request)?.exchangeUrl.href, values.APP_MCP_TOKEN_EXCHANGE_URL);
  const browserHeaders = { origin, "sec-fetch-site": "same-origin" };
  const browser = (input: object, additionalHeaders?: Record<string, string>) =>
    mcpRequest(input, { ...browserHeaders, ...additionalHeaders });
  const browserCatalog: typeof import("./graphql-mcp-tools").discoverGraphqlMcpTools = async (app, token) => {
    assert.equal(app, "internal");
    assert.equal(token, "app.session.token");
    return [{
      name: "gravitee_read_internal", title: "Read", description: "Read the actor's data.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async execute() { return { app }; },
    }];
  };
  const readInternal = readToolsFor("internal");
  const anonymous = await serveBrowserMcp(browser({ method: "tools/list" }), readInternal, publicMcpTools, browserCatalog);
  assert.equal(anonymous.status, 401);
  const signedIn = { authorization: "Bearer app.session.token" };
  const forbidden = await serveBrowserMcp(browser({ method: "tools/list" }, {
    ...signedIn, origin: "https://other.example.test", "sec-fetch-site": "cross-site",
  }), readInternal, publicMcpTools, browserCatalog);
  assert.equal(forbidden.status, 403);
  const protectedList = await serveBrowserMcp(browser({ method: "tools/list" }, signedIn),
    readInternal, publicMcpTools, browserCatalog);
  assert.equal(protectedList.headers.get("cloudflare-cdn-cache-control"), "no-store");
  assert.deepEqual((await mcpResult(protectedList)).result.tools.map(tool => tool.name), ["gravitee_read_internal"]);
  const toolCall = () => browser({ method: "tools/call", params: { name: "gravitee_read_internal" } }, signedIn);
  const call = await serveBrowserMcp(toolCall(), readInternal, publicMcpTools, browserCatalog);
  assert.deepEqual((await mcpResult(call)).result.structuredContent, { app: "internal" });
  assert.equal((await servePublicMcp(toolCall(), readInternal)).status, 401);

  const metadata = serveMcpResourceMetadata(new Request(`${origin}/.well-known/oauth-protected-resource/mcp`));
  assert.deepEqual(await metadata.json(), {
    resource: `${origin}/mcp`, authorization_servers: [values.APP_MCP_ISSUER],
    scopes_supported: ["mcp:internal-preview"], bearer_methods_supported: ["header"],
  });
  assert.equal(serveMcpResourceMetadata(new Request("https://production.example.test/.well-known/oauth-protected-resource/mcp")).status, 404);
});

test("MCP caller tokens use the managed signing-key endpoint and verify issuer, audience and scope", async (t) => {
  const issuer = "https://identity.example.test/realms/internal";
  const resource = {
    url: `${origin}/mcp`, issuer, scope: "mcp:internal-preview", app: "internal",
    jwksUrl: new URL("https://identity-origin.example.test/realms/internal/protocol/openid-connect/certs"),
    gatewaySlug: "internal-preview", exchangeUrl: new URL("https://login.example.test/v1/auth/token-exchange"),
  };
  const keys = await generateKeyPair("RS256", { extractable: true });
  const jwk = await exportJWK(keys.publicKey);
  const fetchKeys = t.mock.method(globalThis, "fetch", async (input: string) => {
    assert.equal(input, resource.jwksUrl.href);
    return Response.json({ keys: [{ ...jwk, kid: "fixture" }] });
  });
  const signed = (audience: string, scope: string, expiration = "5m", tokenIssuer = issuer) => new SignJWT({ typ: "Bearer", scope })
    .setProtectedHeader({ alg: "RS256", kid: "fixture" })
    .setSubject("signed-in-user").setIssuer(tokenIssuer).setAudience(audience).setExpirationTime(expiration)
    .sign(keys.privateKey);
  const request = (token: string) => new Request(resource.url, { headers: { authorization: `Bearer ${token}` } });
  const valid = await signed(resource.url, resource.scope);
  assert.equal((await verifyMcpCaller(request(valid), resource)).subject, "signed-in-user");
  assert.equal((await verifyMcpCaller(request(await signed("https://production.example.test/mcp", resource.scope)), resource)).error, "invalid_token");
  assert.equal((await verifyMcpCaller(request(await signed(resource.url, "mcp:internal")), resource)).error, "insufficient_scope");
  assert.equal((await verifyMcpCaller(request(await signed(resource.url, resource.scope, "-1m")), resource)).error, "invalid_token");
  assert.equal((await verifyMcpCaller(request(await signed(resource.url, resource.scope, "5m", resource.jwksUrl.origin)), resource)).error, "invalid_token");
  assert.equal(fetchKeys.mock.callCount(), 1);
});
