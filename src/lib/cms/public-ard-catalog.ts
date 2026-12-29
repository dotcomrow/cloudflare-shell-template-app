import type { AppShellSitemapEntry } from "./directus/types";
import type { PublicCmsDiscoveryEntry } from "./public-cms-functions";

import { readMcpResource } from "./graphql-mcp-auth";
import { mcpCatalogEntry } from "./mcp-server-card";

export const ARD_CONTENT_KEY = "public-ard-catalog";
const CATALOG_MEDIA_TYPE = "application/ai-catalog+json";
const CATALOG_SPEC_VERSION = "1.0";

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
    specVersion: CATALOG_SPEC_VERSION,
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
    if (!url || url.origin !== origin.origin || url.search || url.hash
      || /^\/(?:api|auth|graphql|mcp|flutter|_next|llms\.txt|\.well-known)(?:\/|$)/i.test(url.pathname)) continue;
    if (page.canonicalUrl && URL.parse(page.canonicalUrl, origin)?.origin !== origin.origin) continue;

    const displayName = (page.title?.trim() || (url.pathname === "/" ? "Home" : page.slug.replaceAll("-", " ")))
      .slice(0, 120);
    // Escape separators (and the escape marker) for consumers that require a restricted URN name.
    const pathName = url.pathname.replace(/[^a-zA-Z0-9.-]/g, (char) =>
      `_${char.charCodeAt(0).toString(16).padStart(2, "0")}`,
    );
    entries.set(url.href, {
      identifier: `urn:air:${origin.hostname}:pages${pathName}:page`,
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

export async function resolvePublicCmsDiscovery(
  requestUrl: URL,
  readSource: () => Promise<{ siteKey: string; configuration?: unknown }>,
  publicFunctions: readonly PublicCmsDiscoveryEntry[],
  readPublicPages: () => Promise<readonly AppShellSitemapEntry[]>,
  readRuntimeServices?: (services: readonly string[]) => Promise<ReadonlySet<string>>,
) {
  if (requestUrl.protocol !== "https:") return null;
  const { siteKey, configuration } = await readSource();
  const config = isRecord(configuration) && configuration.origin === requestUrl.origin
    ? configuration : undefined;
  if (config?.enabled === false) {
    return null;
  }

  const publicPages = siteKey === "internal" ? [] : buildPublicPageEntries(await readPublicPages(), requestUrl);
  // A public homepage is required before advertising an app's resources.
  const homepage = publicPages.find((page) => page.url === `${requestUrl.origin}/`);
  const candidateFunctions = homepage && config?.includePublicFunctions !== false
    ? publicFunctions.filter((entry) => entry.siteKey === siteKey && publicPages.some(
        (page) => page.url === new URL(entry.pagePath, requestUrl.origin).href,
      ))
    : [];
  const runtimeServices = candidateFunctions.flatMap(entry => entry.runtimeService ? [entry.runtimeService] : []);
  const availableServices = runtimeServices.length && readRuntimeServices
    ? await readRuntimeServices(runtimeServices).catch(() => {
      console.warn("[public-ard-catalog] runtime_bindings_unavailable");
      return new Set<string>();
    }) : new Set<string>();
  const eligibleFunctions = candidateFunctions.filter(
    entry => !entry.runtimeService || availableServices.has(entry.runtimeService),
  );
  const entries = new Map(eligibleFunctions.map((entry) => [entry.function, entry]));
  const overrides = config?.entries;
  if (overrides !== undefined && (!Array.isArray(overrides) || overrides.length > 50)) {
    throw new Error("invalid_catalog_entries");
  }
  for (const override of overrides ?? []) {
    if (!isRecord(override) || typeof override.function !== "string") continue;
    const published = entries.get(override.function);
    if (published) entries.set(override.function, {
      ...published,
      displayName: readText(override.displayName ?? published.displayName, 120),
      description: readText(override.description ?? published.description, 600),
      representativeQueries: Array.isArray(override.representativeQueries)
        ? override.representativeQueries.map(query => readText(query, 200)) : published.representativeQueries,
    });
  }

  const catalog = buildPublicArdCatalog({
    origin: requestUrl.origin,
    displayName: config?.displayName ?? homepage?.displayName ?? requestUrl.hostname,
    entries: Array.from(entries.values()),
  }, requestUrl, eligibleFunctions.map((entry) => entry.function));
  if (!catalog) throw new Error("invalid_catalog_origin");
  if (homepage && config?.includePublicPages !== false) catalog.entries.push(...publicPages);
  return { catalog, functions: Array.from(entries.values()), homepage, siteKey };
}

export async function servePublicArdCatalog(
  request: Request,
  readSource: () => Promise<{ siteKey: string; configuration?: unknown }>,
  publicFunctions: readonly PublicCmsDiscoveryEntry[],
  readPublicPages: () => Promise<readonly AppShellSitemapEntry[]>,
  readRuntimeServices?: (services: readonly string[]) => Promise<ReadonlySet<string>>,
): Promise<Response> {
  const headers = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  try {
    const url = new URL(request.url);
    const discoveryHeaders = { ...headers, "x-suncoast-discovery-origin": url.origin };
    const discovery = await resolvePublicCmsDiscovery(
      url, readSource, publicFunctions, readPublicPages, readRuntimeServices,
    );
    if (!discovery) {
      return Response.json({ error: "catalog_not_found" }, { status: 404, headers: discoveryHeaders });
    }
    const { catalog, functions, homepage } = discovery;
    if (homepage || readMcpResource(request)) catalog.entries.push(mcpCatalogEntry(url));
    return Response.json(catalog, {
      headers: {
        ...discoveryHeaders,
        "content-type": CATALOG_MEDIA_TYPE,
        ...(functions.length ? { Link: '</.well-known/api-catalog>; rel="api-catalog"' } : {}),
      },
    });
  } catch {
    console.error("[public-ard-catalog] catalog_unavailable");
    return Response.json({ error: "catalog_unavailable" }, { status: 503, headers });
  }
}
