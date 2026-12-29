import { fetchAppShellArdConfiguration, fetchAppShellSitemapEntries, fetchPublishedPublicRuntimeServices } from "./directus";
import { fetchPublicSitemapEntries } from "./public-cms-updates";
import { resolvePublicCmsDiscovery } from "./public-ard-catalog";
import { getPublicCmsOpenApiOperation, listPublicCmsDiscoveryEntries } from "./public-cms-functions";

const catalogPath = "/.well-known/api-catalog";
const specPath = "/.well-known/openapi.json";
const noStore = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

export function readPublicAppDiscovery(url: URL, includeArticles = false) {
  return resolvePublicCmsDiscovery(
    url, fetchAppShellArdConfiguration, listPublicCmsDiscoveryEntries(),
    () => includeArticles ? fetchPublicSitemapEntries(true) : fetchAppShellSitemapEntries({ includePageMetadata: true }),
    fetchPublishedPublicRuntimeServices,
  );
}

export type PublicAppDiscoveryReader = (url: URL) => ReturnType<typeof readPublicAppDiscovery>;

export async function servePublicApiDiscovery(
  request: Request,
  format: "linkset" | "openapi",
  readDiscovery: PublicAppDiscoveryReader = readPublicAppDiscovery,
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const discovery = await readDiscovery(url);
    if (!discovery?.functions.length) {
      return Response.json({ error: "catalog_not_found" }, { status: 404, headers: noStore });
    }
    const { catalog, functions } = discovery;
    const apiEntries = functions.map(entry => ({
      ...entry,
      path: `/api/cms/functions/${entry.function}`,
    }));
    if (format === "openapi") {
      return Response.json({
        openapi: "3.1.0",
        info: { title: `${catalog.host.displayName} public API`, version: "1.0.0" },
        servers: [{ url: url.origin }],
        paths: Object.fromEntries(apiEntries.map(entry => [
          entry.path,
          { get: { ...getPublicCmsOpenApiOperation(entry.function), summary: entry.displayName, description: entry.description } },
        ])),
      }, { headers: noStore });
    }
    const catalogUrl = new URL(catalogPath, url).href;
    const specUrl = new URL(specPath, url).href;
    return Response.json({
      linkset: [
        {
          anchor: catalogUrl,
          item: apiEntries.map(entry => ({ href: new URL(entry.path, url).href })),
        },
        ...apiEntries.map(entry => ({
          anchor: new URL(entry.path, url).href,
          "service-desc": [{ href: specUrl, type: "application/json" }],
        })),
      ],
    }, {
      headers: {
        ...noStore,
        "content-type": 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
        Link: `<${catalogPath}>; rel="api-catalog", <${specPath}>; rel="service-desc"; type="application/json"`,
      },
    });
  } catch {
    return Response.json({ error: "catalog_unavailable" }, { status: 503, headers: noStore });
  }
}
