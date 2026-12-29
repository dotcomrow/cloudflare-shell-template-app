export const MODERN_MCP_VERSION = "2026-07-28";
export const LEGACY_MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SUPPORTED_MCP_VERSIONS = [MODERN_MCP_VERSION, ...LEGACY_MCP_VERSIONS];
export const MCP_SERVER_CARD_MEDIA_TYPE = "application/mcp-server-card+json";
export const MCP_SERVER_CARD_PATH = "/mcp/server-card";

export function mcpServerInfo(url: URL) {
  return { name: `${url.hostname.split(".").reverse().join(".")}/mcp`, version: "1.0.0" };
}

export function mcpCatalogEntry(url: URL) {
  return {
    identifier: `urn:air:${url.hostname}:mcp:app`,
    displayName: "App MCP server",
    description: "Discover and call the tools available to your account.",
    type: MCP_SERVER_CARD_MEDIA_TYPE,
    url: new URL(MCP_SERVER_CARD_PATH, url).href,
    representativeQueries: ["Which app tools are available to me?", "How can I connect to this app's MCP server?"],
  };
}

export function buildMcpServerCard(url: URL) {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    ...mcpServerInfo(url),
    description: mcpCatalogEntry(url).description,
    websiteUrl: new URL("/", url).href,
    remotes: [{
      type: "streamable-http",
      url: new URL("/mcp", url).href,
      supportedProtocolVersions: SUPPORTED_MCP_VERSIONS,
    }],
  };
}
