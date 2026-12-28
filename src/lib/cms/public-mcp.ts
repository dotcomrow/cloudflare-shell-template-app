import { readPublicAppDiscovery, type PublicAppDiscoveryReader } from "./public-api-catalog";
import { InvalidPublicToolArguments, publicMcpTools } from "./public-mcp-tools";

const MODERN_VERSION = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SUPPORTED_VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS];
const MAX_REQUEST_BYTES = 16_384;
const headers = {
  "cache-control": "no-store",
  "cdn-cache-control": "no-store",
  "cloudflare-cdn-cache-control": "no-store",
  "x-content-type-options": "nosniff",
};
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

type RpcId = string | number | null;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rpcError(id: RpcId, code: number, message: string, status = 200, data?: object) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message, ...(data && { data }) } }, { status, headers });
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

export async function servePublicMcp(
  request: Request,
  readDiscovery: PublicAppDiscoveryReader = readPublicAppDiscovery,
  listTools = publicMcpTools,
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
  const modern = bodyVersion !== undefined || (versionHeader !== null && !LEGACY_VERSIONS.includes(versionHeader))
    || body.method === "server/discover";

  if (modern) {
    if (typeof bodyVersion !== "string" || versionHeader !== bodyVersion
      || request.headers.get("mcp-method") !== body.method
      || (body.method === "tools/call" && readMcpName(request) !== params.name)) {
      return rpcError(id, -32020, "MCP request metadata does not match.", 400);
    }
    if (bodyVersion !== MODERN_VERSION) {
      return rpcError(id, -32022, "Unsupported protocol version.", 400, {
        supported: SUPPORTED_VERSIONS, requested: bodyVersion,
      });
    }
    if (!isObject(metadata["io.modelcontextprotocol/clientCapabilities"])) {
      return rpcError(id, -32602, "Expected client capabilities.", 400);
    }
  }

  const url = new URL(request.url);
  if (url.protocol !== "https:") return rpcError(id, -32600, "HTTPS required.", 400);
  let discovery: Awaited<ReturnType<PublicAppDiscoveryReader>>;
  try {
    discovery = await readDiscovery(url);
  } catch {
    return rpcError(id, -32603, "App discovery is temporarily unavailable.", 503);
  }
  if (!discovery?.homepage) return rpcError(id, -32601, "This app does not publish MCP tools.", 404);

  if (id === null) {
    if (!modern && ["notifications/initialized", "notifications/cancelled"].includes(body.method)) {
      return new Response(null, { status: 202, headers });
    }
    return rpcError(null, -32600, "Invalid notification.", 400);
  }

  const serverInfo = { name: url.hostname, title: discovery.catalog.host.displayName, version: "1.0.0" };
  const capabilities = { tools: {} };
  const result = (value: object, cacheable = false) => Response.json({
    jsonrpc: "2.0", id,
    result: modern ? {
      resultType: "complete",
      _meta: { "io.modelcontextprotocol/serverInfo": serverInfo },
      ...(cacheable && { ttlMs: 0, cacheScope: "public" }),
      ...value,
    } : value,
  }, { headers });

  if (modern && body.method === "server/discover") return result({ supportedVersions: SUPPORTED_VERSIONS, capabilities }, true);
  if (!modern && body.method === "initialize") {
    if (typeof params.protocolVersion !== "string") return rpcError(id, -32602, "Expected protocol version.");
    const protocolVersion = LEGACY_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : LEGACY_VERSIONS[0];
    return result({ protocolVersion, capabilities, serverInfo });
  }
  if (!modern && body.method === "ping") return result({});
  if (body.method !== "tools/list" && body.method !== "tools/call") {
    return rpcError(id, -32601, "Method not found.", modern ? 404 : 200);
  }

  const tools = listTools(discovery, url);
  if (body.method === "tools/list") {
    if (params.cursor !== undefined) return rpcError(id, -32602, "Invalid cursor.");
    return result({
      tools: tools.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema, annotations })),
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
    return result({ content: [{ type: "text", text: "The public tool could not complete its request." }], isError: true });
  }
}
