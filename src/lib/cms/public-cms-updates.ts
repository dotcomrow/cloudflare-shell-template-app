import { executeGraphQL, fetchAppShellPublicPage, fetchAppShellSitemapEntries } from "./directus";
import type { AppShellSitemapEntry } from "./directus/types";
import { PUBLIC_UPDATE_ARTICLE_PATH } from "./public-update-path";

const CMS_UPDATES_ACTION = "gravitee_cms_content_resolver_api_list_cms_updates_updates_get";
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_OFFSET = 100_000;
const MAX_REPEATED_FILTERS = 20;
const MAX_SITEMAP_PAGES = 50;

export const publicCmsUpdatesOpenApi = {
  operationId: "listPublishedUpdates",
  parameters: [
    ...([["category", 100], ["tag", 100], ["q", 200]] as const).map(([name, maxLength]) => ({
      name, in: "query", style: "form", explode: true,
      schema: { type: "array", maxItems: MAX_REPEATED_FILTERS, items: { type: "string", maxLength } },
    } as const)),
    {
      name: "limit", in: "query",
      schema: { type: "integer", default: DEFAULT_LIMIT, minimum: 1, maximum: MAX_LIMIT },
    },
    {
      name: "offset", in: "query",
      schema: { type: "integer", default: 0, minimum: 0, maximum: MAX_OFFSET },
    },
  ] as const,
  responses: {
    200: {
      description: "Published updates and pagination.",
      content: {
        "application/json": {
          schema: {
            type: "object", required: ["ok", "items", "pagination"],
            properties: {
              ok: { type: "boolean" },
              items: { type: "array", items: { type: "object" } },
              pagination: {
                type: "object", required: ["count", "total", "limit", "offset"],
                properties: Object.fromEntries(
                  ["count", "total", "limit", "offset"].map(name => [name, { type: "integer", minimum: 0 }]),
                ),
              },
            },
          },
        },
      },
    },
    400: { description: "Invalid query parameters." },
    502: { description: "The source service could not answer." },
  },
};

const CMS_UPDATES_MUTATION = `
  mutation PublicCmsUpdates($input: json) {
    ${CMS_UPDATES_ACTION}(input: $input)
  }
`;

export type PublicCmsGraphQLExecutor = (
  query: string,
  variables: Record<string, unknown>,
  options: {
    timeoutMs: number;
    maxResponseBytes: number;
    requireJson: true;
    rejectRedirects: true;
    sanitizeErrors: true;
  },
) => Promise<Record<string, unknown>>;

export class PublicCmsUpdatesRequestError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "PublicCmsUpdatesRequestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTextFilters(
  searchParams: URLSearchParams,
  field: "category" | "tag" | "q",
  maxLength: number,
): string | string[] | undefined {
  const values = searchParams.getAll(field).map((value) => value.trim()).filter(Boolean);
  if (values.length === 0) {
    return undefined;
  }
  if (values.length > MAX_REPEATED_FILTERS || values.some((value) => value.length > maxLength)) {
    throw new PublicCmsUpdatesRequestError(`invalid_${field}`);
  }
  return values.length === 1 ? values[0] : values;
}

function readInteger(
  searchParams: URLSearchParams,
  field: "limit" | "offset",
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const values = searchParams.getAll(field);
  if (values.length === 0) {
    return fallback;
  }
  if (values.length !== 1 || !/^\d+$/.test(values[0]?.trim() ?? "")) {
    throw new PublicCmsUpdatesRequestError(`invalid_${field}`);
  }
  const value = Number(values[0]);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new PublicCmsUpdatesRequestError(`invalid_${field}`);
  }
  return value;
}

export function parsePublicCmsUpdatesQuery(searchParams: URLSearchParams): Record<string, unknown> {
  const allowedFields = new Set(["category", "tag", "q", "limit", "offset"]);
  for (const field of searchParams.keys()) {
    if (!allowedFields.has(field)) {
      throw new PublicCmsUpdatesRequestError("unsupported_query_field");
    }
  }

  const category = readTextFilters(searchParams, "category", 100);
  const tag = readTextFilters(searchParams, "tag", 100);
  const q = readTextFilters(searchParams, "q", 200);
  const limit = readInteger(searchParams, "limit", DEFAULT_LIMIT, 1, MAX_LIMIT);
  const offset = readInteger(searchParams, "offset", 0, 0, MAX_OFFSET);

  return {
    ...(category === undefined ? {} : { category }),
    ...(tag === undefined ? {} : { tag }),
    ...(q === undefined ? {} : { q }),
    limit,
    offset,
  };
}

function readPaginationInteger(
  pagination: Record<string, unknown>,
  field: "count" | "total" | "limit" | "offset",
): number {
  const value = pagination[field];
  if (!Number.isSafeInteger(value) || Number(value) < 0) {
    throw new Error("invalid_action_pagination");
  }
  return Number(value);
}

function parseActionResult(value: unknown) {
  let result = value;
  if (typeof result === "string") {
    try {
      result = JSON.parse(result) as unknown;
    } catch {
      throw new Error("invalid_action_json");
    }
  }
  if (!isRecord(result) || !Array.isArray(result.items) || !isRecord(result.pagination)) {
    throw new Error("invalid_action_result");
  }
  const pagination = {
    count: readPaginationInteger(result.pagination, "count"),
    total: readPaginationInteger(result.pagination, "total"),
    limit: readPaginationInteger(result.pagination, "limit"),
    offset: readPaginationInteger(result.pagination, "offset"),
  };
  if (pagination.count !== result.items.length || pagination.count > pagination.total) {
    throw new Error("invalid_action_pagination");
  }
  return {
    ok: result.ok === true,
    items: result.items as unknown[],
    pagination,
  };
}

export async function requestPublicCmsUpdates(
  query: Record<string, unknown>,
  graphql: PublicCmsGraphQLExecutor = (operation, variables, options) =>
    executeGraphQL<Record<string, unknown>>(operation, variables, options),
) {
  const usePreviewCache = process.env.DIRECTUS_CONTENT_SITE_KEY?.trim() === "external"
    && process.env.DIRECTUS_CONTENT_RELEASE_CHANNEL?.trim().toLowerCase() === "preview";
  const sourceQuery = usePreviewCache
    ? { ...query, site_key: "external", release_channel: "preview" }
    : query;
  const data = await graphql(
    CMS_UPDATES_MUTATION,
    { input: { query: sourceQuery } },
    {
      timeoutMs: 5_000,
      maxResponseBytes: 1_048_576,
      requireJson: true,
      rejectRedirects: true,
      sanitizeErrors: true,
    },
  );
  return parseActionResult(data[CMS_UPDATES_ACTION]);
}

export async function listPublicUpdateSitemapEntries(graphql?: PublicCmsGraphQLExecutor, includeTitles = false) {
  const entries = new Map<string, { path: string; lastModified?: string; title?: string }>();
  let offset = 0;
  for (let page = 0; page < MAX_SITEMAP_PAGES; page += 1) {
    const { ok, items, pagination } = await requestPublicCmsUpdates({ limit: DEFAULT_LIMIT, offset }, graphql);
    if (!ok || pagination.offset !== offset) throw new Error("Unable to list published updates for the sitemap.");
    for (const item of items) {
      if (!isRecord(item) || item.status !== "published" || typeof item.slug !== "string") continue;
      const path = `/updates/${item.slug}`;
      if (!PUBLIC_UPDATE_ARTICLE_PATH.test(path)) continue;
      const modified = item.date_updated ?? item.published_at ?? item.date_created;
      const timestamp = typeof modified === "string" ? Date.parse(modified) : NaN;
      entries.set(path, {
        path,
        lastModified: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined,
        ...(includeTitles && typeof item.title === "string" ? { title: item.title } : {}),
      });
    }
    offset += items.length;
    if (items.length === 0 || offset >= pagination.total) break;
  }
  return [...entries.values()];
}

export async function fetchPublicSitemapEntries(includePageMetadata = false): Promise<AppShellSitemapEntry[]> {
  const pages = await fetchAppShellSitemapEntries({ includePageMetadata });
  if (process.env.DIRECTUS_CONTENT_SITE_KEY?.trim() !== "external"
    || !pages.some(page => page.path === "/updates")) return pages;
  try {
    if (!await fetchAppShellPublicPage("updates/:slug")) return pages;
    const paths = new Set(pages.map(page => page.path));
    const articles = await listPublicUpdateSitemapEntries(undefined, includePageMetadata);
    return [...pages, ...articles.filter(article => !paths.has(article.path)).map(article => ({
      ...article, slug: article.path.slice(1),
    }))];
  } catch {
    console.warn("[sitemap] Published update articles could not be listed.");
    return pages;
  }
}

export const publicCmsUpdatesTestConstants = {
  action: CMS_UPDATES_ACTION,
};
