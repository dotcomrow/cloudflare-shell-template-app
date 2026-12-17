import type { AppShellSitemapEntry } from "./directus/types";

export const ARD_CONTENT_KEY = "public-ard-catalog";
const CATALOG_MEDIA_TYPE = "application/ai-catalog+json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readText(value: unknown, maxLength: number): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > maxLength) throw new Error("invalid_catalog_text");
  return text;
}

export function buildPublicArdCatalog(
  configuration: unknown,
  requestUrl: URL,
  publicFunctions: readonly string[],
) {
  if (!isRecord(configuration) || requestUrl.protocol !== "https:"
    || configuration.origin !== requestUrl.origin) {
    return null;
  }

  const configuredEntries = configuration.entries;
  if (!Array.isArray(configuredEntries) || configuredEntries.length > 50) {
    throw new Error("invalid_catalog_entries");
  }
  const seen = new Set<string>();
  const entries = configuredEntries.map((entry: unknown) => {
    if (!isRecord(entry)) throw new Error("invalid_catalog_entry");
    const name = entry.function;
    if (typeof name !== "string" || !/^[a-z][a-z0-9_-]{0,62}$/.test(name)
      || !publicFunctions.includes(name) || seen.has(name)) {
      throw new Error("invalid_catalog_function");
    }
    seen.add(name);

    const queries = entry.representativeQueries;
    if (!Array.isArray(queries) || queries.length < 2 || queries.length > 5) {
      throw new Error("invalid_catalog_queries");
    }

    return {
      identifier: `urn:air:${requestUrl.hostname}:${name}:dataset`,
      displayName: readText(entry.displayName, 120),
      description: readText(entry.description, 600),
      type: "application/json",
      url: new URL(`/api/cms/functions/${name}`, requestUrl.origin).href,
      representativeQueries: queries.map((query: unknown) => readText(query, 200)),
    };
  });

  return {
    specVersion: "0.9",
    host: { displayName: readText(configuration.displayName, 120) },
    entries,
  };
}

function buildPublicPageEntries(pages: readonly AppShellSitemapEntry[], origin: URL) {
  const entries = new Map<string, {
    identifier: string;
    displayName: string;
    description: string;
    type: string;
    url: string;
    representativeQueries: string[];
  }>();
  for (const page of pages) {
    if (!page.path.startsWith("/") || page.path.startsWith("//")) continue;
    const url = URL.parse(page.path, origin);
    if (!url || url.origin !== origin.origin || url.search || url.hash) continue;
    if (page.canonicalUrl && URL.parse(page.canonicalUrl, origin)?.origin !== origin.origin) continue;

    const displayName = (page.title?.trim() || (url.pathname === "/" ? "Home" : page.slug.replaceAll("-", " ")))
      .slice(0, 120);
    entries.set(url.href, {
      identifier: `urn:air:${origin.hostname}:pages${url.pathname}:page`,
      displayName,
      description: page.description?.trim().slice(0, 600) || `Read the public ${displayName} page.`,
      type: "text/html",
      url: url.href,
      representativeQueries: [
        `Where can I read about ${displayName}?`,
        `What does the ${displayName} page cover?`,
      ],
    });
  }
  return Array.from(entries.values());
}

export async function servePublicArdCatalog(
  request: Request,
  readConfiguration: () => Promise<unknown>,
  publicFunctions: readonly string[],
  readPublicPages: () => Promise<readonly AppShellSitemapEntry[]> = async () => [],
): Promise<Response> {
  const headers = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  try {
    const configuration = await readConfiguration();
    const requestUrl = new URL(request.url);
    const catalog = buildPublicArdCatalog(configuration, requestUrl, publicFunctions);
    if (!catalog) return Response.json({ error: "catalog_not_found" }, { status: 404, headers });
    if (isRecord(configuration) && configuration.includePublicPages === true) {
      catalog.entries.push(...buildPublicPageEntries(await readPublicPages(), requestUrl));
    }
    return Response.json(catalog, {
      headers: { ...headers, "content-type": CATALOG_MEDIA_TYPE },
    });
  } catch {
    console.error("[public-ard-catalog] catalog_unavailable");
    return Response.json({ error: "catalog_unavailable" }, { status: 503, headers });
  }
}
