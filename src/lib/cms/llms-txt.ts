import { readPublicAppDiscovery, type PublicAppDiscoveryReader } from "./public-api-catalog";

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
  const destination = url.replace(/</g, "%3C").replace(/>/g, "%3E");
  const note = description ? `: ${markdownText(description)}` : "";
  return `- [${markdownText(title)}](<${destination}>)${note}`;
}

export async function serveLlmsTxt(
  request: Request,
  readDiscovery: PublicAppDiscoveryReader = url => readPublicAppDiscovery(url, true),
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const discovery = await readDiscovery(url);
    if (!discovery) return new Response("This app does not publish an agent index.\n", { status: 404, headers });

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
      sections.push(["## Public pages", ...pageLinks].join("\n"));
      sections.push([
        "## Site discovery",
        link("Sitemap", new URL("/sitemap.xml", url).href),
        link("Public content catalog", new URL("/.well-known/ai-catalog.json", url).href),
      ].join("\n"));
    }

    if (serviceLinks.length || pageLinks.length) {
      sections.push([
        "## APIs and tools",
        link("MCP server", new URL("/mcp", url).href, "Connect using MCP Streamable HTTP."),
        ...(serviceLinks.length ? [
          link("OpenAPI", new URL("/.well-known/openapi.json", url).href),
          ...serviceLinks,
        ] : []),
      ].join("\n"));
    }

    return new Response(sections.join("\n\n") + "\n", { headers });
  } catch {
    return new Response("The app index is temporarily unavailable.\n", { status: 503, headers });
  }
}
