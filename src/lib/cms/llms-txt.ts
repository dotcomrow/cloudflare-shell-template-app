import { readPublicAppDiscovery, type PublicAppDiscoveryReader } from "./public-api-catalog";
import { readMcpResource } from "./graphql-mcp-auth";

import { MCP_SERVER_CARD_PATH } from "./mcp-server-card";

const headers = {
  "cache-control": "no-store",
  "content-type": "text/plain; charset=utf-8",
  "x-content-type-options": "nosniff",
};
const MAX_PAGE_LINKS = 100;

function markdownText(text: string): string {
  return text.replace(/[\r\n\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim()
    .replace(/[\\`*_[\]<>]/g, "\\$&");
}

function link(title: string, url: string, description?: string): string {
  const label = markdownText(title.replace(/[[\]]/g, bracket => `&#${bracket.charCodeAt(0)};`));
  const destination = url.replace(/[()<>\\]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const note = description ? `: ${markdownText(description)}` : "";
  return `- [${label}](${destination})${note}`;
}

export async function serveLlmsTxt(
  request: Request,
  readDiscovery: PublicAppDiscoveryReader = url => readPublicAppDiscovery(url, true),
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const discoveryHeaders = { ...headers, "x-suncoast-discovery-origin": url.origin };
    const discovery = await readDiscovery(url);
    if (!discovery) return new Response("This app does not publish an agent index.\n", { status: 404, headers: discoveryHeaders });

    const { catalog, homepage } = discovery;
    const pages = catalog.entries.filter(entry => entry.type === "text/html");
    const pageLinks = pages.slice(0, MAX_PAGE_LINKS).map(page => link(page.displayName, page.url, page.description));
    const serviceLinks = catalog.entries.filter(entry => entry.type === "application/json")
      .map(entry => link(entry.displayName, entry.url, entry.description));

    const sections = [
      `# ${markdownText(homepage ? catalog.host.displayName : url.hostname)}`,
      ...(homepage ? [`> ${markdownText(homepage.description)}`] : []),
    ];
    if (pageLinks.length) {
      sections.push(["## Public pages", "", ...pageLinks].join("\n"));
      sections.push([
        "## Site discovery",
        "",
        link("Sitemap", new URL("/sitemap.xml", url).href),
        link("Public content catalog", new URL("/.well-known/ai-catalog.json", url).href),
      ].join("\n"));
    }

    const mcpResource = readMcpResource(request);
    if (serviceLinks.length || pageLinks.length || mcpResource) {
      sections.push([
        "## APIs and tools",
        "",
        link("MCP server", new URL("/mcp", url).href, mcpResource
          ? "Connect using MCP Streamable HTTP. Sign in to list the tools available to your account."
          : "Connect using MCP Streamable HTTP and list the published tools."),
        link("MCP server card", new URL(MCP_SERVER_CARD_PATH, url).href),
        ...(!pageLinks.length ? [link("AI catalog", new URL("/.well-known/ai-catalog.json", url).href)] : []),
        ...(serviceLinks.length ? [
          link("OpenAPI", new URL("/.well-known/openapi.json", url).href),
          ...serviceLinks,
        ] : []),
      ].join("\n"));
    }

    return new Response(sections.join("\n\n") + "\n", { headers: discoveryHeaders });
  } catch {
    return new Response("The app index is temporarily unavailable.\n", { status: 503, headers });
  }
}
