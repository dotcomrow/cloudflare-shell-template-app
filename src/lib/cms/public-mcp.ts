import { readPublicAppDiscovery, type PublicAppDiscoveryReader } from "./public-api-catalog";
import { exchangeMcpToken, mcpAuthChallenge, readMcpResource, verifyMcpCaller } from "./graphql-mcp-auth";
import { discoverGraphqlMcpTools } from "./graphql-mcp-tools";
import { LEGACY_MCP_VERSIONS, MODERN_MCP_VERSION, mcpServerInfo, SUPPORTED_MCP_VERSIONS } from "./mcp-server-card";
import { InvalidPublicToolArguments, publicMcpTools } from "./public-mcp-tools";

const MAX_REQUEST_BYTES = 16_384;
const headers = {
  "cache-control": "no-store",
  "cdn-cache-control": "no-store",
  "cloudflare-cdn-cache-control": "no-store",
  "x-content-type-options": "nosniff",
};


type RpcId = string | number | null;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rpcError(id: RpcId, code: number, message: string, status = 200, data?: object, challenge?: string) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message, ...(data && { data }) } }, {
    status,
    headers: { ...headers, ...(challenge && { "www-authenticate": challenge }) },
  });
}

function acceptsMcpResponse(request: Request): boolean {
  const media = request.headers.get("accept")?.toLowerCase().split(",").flatMap(part => {
    const [type, ...parameters] = part.split(";").map(value => value.trim());
    const quality = parameters.find(p => p.startsWith("q="));
    return quality && !(Number(quality.slice(2)) > 0) ? [] : [type];
  });
  return Boolean(media?.includes("application/json") && media.includes("text/event-stream"));
}

async function readRpcRequest(request: Request): Promise<unknown> {
  if (!request.body) throw new SyntaxError();
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REQUEST_BYTES) {
      void reader.cancel().catch(() => {});
      throw new RangeError();
    }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode()) as unknown;
}

function originAccepted(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin === null || origin === new URL(request.url).origin;
}

function readMcpName(request: Request): string | null {
  const value = request.headers.get("mcp-name");
  const encoded = value?.match(/^=\?base64\?([A-Za-z0-9+/=]+)\?=$/);
  if (!encoded) return value;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(encoded[1]), char => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function rejectMcpMethod(request: Request): Response {
  return originAccepted(request)
    ? new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } })
    : rpcError(null, -32600, "Origin not allowed.", 403);
}

export function servePublicMcp(
  request: Request,
  readDiscovery: PublicAppDiscoveryReader = readPublicAppDiscovery,
  listTools = publicMcpTools,
): Promise<Response> {
  return serveMcp(request, readDiscovery, listTools);
}

export function serveBrowserMcp(
  request: Request,
  readDiscovery: PublicAppDiscoveryReader = readPublicAppDiscovery,
  listTools = publicMcpTools,
  discoverTools = discoverGraphqlMcpTools,
): Promise<Response> {
  if (request.headers.get("origin") !== new URL(request.url).origin
    || request.headers.get("sec-fetch-site") !== "same-origin") {
    return Promise.resolve(rpcError(null, -32600, "Origin not allowed.", 403));
  }
  const authorization = request.headers.get("authorization");
  const accessToken = authorization?.match(/^Bearer ([A-Za-z0-9_.-]{1,16384})$/i)?.[1];
  if (authorization && !accessToken) {
    return Promise.resolve(rpcError(null, -32600, "The browser credential was not accepted.", 401));
  }
  return serveMcp(request, readDiscovery, listTools, { accessToken, discoverTools });
}

async function serveMcp(
  request: Request,
  readDiscovery: PublicAppDiscoveryReader,
  listTools: typeof publicMcpTools,
  browser?: { accessToken?: string; discoverTools: typeof discoverGraphqlMcpTools },
): Promise<Response> {
  if (!originAccepted(request)) return rpcError(null, -32600, "Origin not allowed.", 403);
  if (!acceptsMcpResponse(request)) return rpcError(null, -32600, "Accept JSON and event streams.", 406);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return rpcError(null, -32600, "Expected application/json.", 415);
  }

  let body: unknown;
  try {
    body = await readRpcRequest(request);
  } catch (error) {
    return error instanceof RangeError
      ? rpcError(null, -32600, "Request too large.", 413)
      : rpcError(null, -32700, "Parse error.", 400);
  }

  if (!isObject(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string"
    || (body.id !== undefined && typeof body.id !== "string" && !Number.isSafeInteger(body.id))
    || (body.params !== undefined && !isObject(body.params))) {
    return rpcError(null, -32600, "Invalid request.", 400);
  }

  const id = typeof body.id === "string" || typeof body.id === "number" ? body.id : null;
  const params = (body.params ?? {}) as Record<string, unknown>;
  const versionHeader = request.headers.get("mcp-protocol-version");
  const metadata = isObject(params._meta) ? params._meta : {};
  const bodyVersion = metadata["io.modelcontextprotocol/protocolVersion"];
  const modern = bodyVersion !== undefined || (versionHeader !== null && !LEGACY_MCP_VERSIONS.includes(versionHeader))
    || body.method === "server/discover";

  if (modern) {
    if (typeof bodyVersion !== "string" || versionHeader !== bodyVersion
      || request.headers.get("mcp-method") !== body.method
      || (body.method === "tools/call" && readMcpName(request) !== params.name)) {
      return rpcError(id, -32020, "MCP request metadata does not match.", 400);
    }
    if (bodyVersion !== MODERN_MCP_VERSION) {
      return rpcError(id, -32022, "Unsupported protocol version.", 400, {
        supported: SUPPORTED_MCP_VERSIONS, requested: bodyVersion,
      });
    }
    if (!isObject(metadata["io.modelcontextprotocol/clientCapabilities"])) {
      return rpcError(id, -32602, "Expected client capabilities.", 400);
    }
  }

  const url = new URL(request.url);
  if (url.protocol !== "https:") return rpcError(id, -32600, "HTTPS required.", 400);
  const resource = readMcpResource(request);
  let discovery: Awaited<ReturnType<PublicAppDiscoveryReader>> = null;
  try {
    discovery = await readDiscovery(url);
  } catch {
    if (!resource || !request.headers.has("authorization")) {
      return rpcError(id, -32603, "App discovery is temporarily unavailable.", 503);
    }
  }

  const protectedCall = body.method === "tools/call" && typeof params.name === "string" && params.name.startsWith("gravitee_");
  const authenticatedRequest = !browser && resource
    && (!discovery?.homepage || protectedCall || request.headers.has("authorization"));
  const browserToken = resource ? browser?.accessToken : undefined;
  let caller: { token: string; subject: string } | undefined;
  if (authenticatedRequest) {
    if (!request.headers.has("authorization")) {
      return rpcError(id, -32600, "Sign in to use this app's tools.", 401, undefined, mcpAuthChallenge(resource));
    }
    const verification = await verifyMcpCaller(request, resource);
    if (verification.error) {
      const status = verification.error === "insufficient_scope" ? 403 : 401;
      return rpcError(id, -32600, "The MCP credential was not accepted.", status, undefined,
        mcpAuthChallenge(resource, verification.error));
    }
    caller = verification;
  } else if (!discovery?.homepage && !browserToken) {
    if (browser && resource) return rpcError(id, -32600, "Sign in to use this app's tools.", 401);
    return rpcError(id, -32601, "This app does not publish MCP tools.", 404);
  }

  if (id === null) {
    if (!modern && ["notifications/initialized", "notifications/cancelled"].includes(body.method)) {
      return new Response(null, { status: 202, headers });
    }
    return rpcError(null, -32600, "Invalid notification.", 400);
  }

  const serverInfo = { ...mcpServerInfo(url), title: discovery?.homepage ? discovery.catalog.host.displayName : url.hostname };
  const capabilities = { tools: {} };
  const result = (value: object, cacheable = false) => Response.json({
    jsonrpc: "2.0", id,
    result: modern ? {
      resultType: "complete",
      _meta: { "io.modelcontextprotocol/serverInfo": serverInfo },
      ...(cacheable && { ttlMs: 0, cacheScope: caller || browserToken ? "private" : "public" }),
      ...value,
    } : value,
  }, { headers });

  if (modern && body.method === "server/discover") return result({ supportedVersions: SUPPORTED_MCP_VERSIONS, capabilities }, true);
  if (!modern && body.method === "initialize") {
    if (typeof params.protocolVersion !== "string") return rpcError(id, -32602, "Expected protocol version.");
    const protocolVersion = LEGACY_MCP_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : LEGACY_MCP_VERSIONS[0];
    return result({ protocolVersion, capabilities, serverInfo });
  }
  if (!modern && body.method === "ping") return result({});
  if (body.method !== "tools/list" && body.method !== "tools/call") {
    return rpcError(id, -32601, "Method not found.", modern ? 404 : 200);
  }

  const tools = discovery?.homepage ? listTools(discovery, url) : [];
  if (resource && (browserToken || caller)) {
    try {
      const graphqlToken = caller ? await exchangeMcpToken(resource, caller.token, caller.subject) : browserToken;
      if (graphqlToken) {
        const discoverTools = browser?.discoverTools ?? discoverGraphqlMcpTools;
        tools.push(...await discoverTools(resource.app, graphqlToken));
      }
    } catch {
      return rpcError(id, -32603, "The authenticated GraphQL catalog is temporarily unavailable.", 503);
    }
  }
  if (body.method === "tools/list") {
    if (params.cursor !== undefined) return rpcError(id, -32602, "Invalid cursor.");
    return result({
      tools: tools.map(({ name, title, description, inputSchema, readOnly = true }) => ({
        name, title, description, inputSchema,
        annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, idempotentHint: readOnly, openWorldHint: false },
      })),
    }, true);
  }

  const tool = tools.find(entry => entry.name === params.name);
  if (!tool || (params.arguments !== undefined && !isObject(params.arguments))) {
    return rpcError(id, -32602, "Unknown tool or invalid arguments.");
  }
  try {
    const output = await tool.execute((params.arguments ?? {}) as Record<string, unknown>);
    return result({ content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output });
  } catch (error) {
    if (error instanceof InvalidPublicToolArguments) return rpcError(id, -32602, "Invalid tool arguments.");
    return result({ content: [{ type: "text", text: "The tool could not complete its request." }], isError: true });
  }
}
