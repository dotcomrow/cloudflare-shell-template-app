import { getCloudflareContext } from "@opennextjs/cloudflare";

type GraphQLError = {
  message: string;
};

type GraphQLPayload<TData> = {
  data?: TData;
  errors?: GraphQLError[];
};

type TokenPayload = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
};

type D1PreparedStatement = {
  bind: (...values: unknown[]) => D1PreparedStatement;
  first: <TRow = unknown>() => Promise<TRow | null>;
  run: () => Promise<unknown>;
};

type D1Database = {
  exec: (query: string) => Promise<unknown>;
  prepare: (query: string) => D1PreparedStatement;
};

type ServiceBindingFetcher = {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};

type RequestAuthMode = "bearer" | "client-headers-only" | "none";

type CacheRow = {
  payload: string;
  fetched_at: number;
  expires_at: number;
};

type CmsQueryConfig = {
  collection: string;
  fields: string[];
  slug: string;
  slugField: string;
  siteKey: string;
  useSlugFilter: boolean;
};

type CmsLayoutConfig = {
  collection: string;
  fields: string[];
  pageLayoutField: string;
  templateKeyField: string;
  htmlField: string;
  cssField: string;
};

type CmsCacheConfig = {
  key: string;
  ttlSeconds: number;
  allowRuntimeRefresh: boolean;
};

export type AppShellSection = {
  id?: string | number;
  title?: string;
  subtitle?: string;
  body?: string;
  cta_label?: string;
  cta_url?: string;
  updated_at?: string;
  [key: string]: unknown;
};

export type AppShellContent = {
  collection: string;
  hero: AppShellSection | null;
  sections: AppShellSection[];
  renderedHtml: string;
  renderedCss?: string;
  layoutTemplateKey?: string;
  fetchedAt: string;
  error?: string;
  source: "cache" | "origin";
  cacheKey: string;
  cacheState: "hit-fresh" | "hit-stale" | "miss" | "origin";
  expiresAt?: string;
};

export type AppShellCacheRefreshResult = {
  ok: boolean;
  cacheKey: string;
  fetchedAt: string;
  expiresAt?: string;
  purgedEntries?: number;
  mode: "refresh" | "purge-and-refresh";
  error?: string;
  source: "origin";
};

export type AppShellCachePurgeResult = {
  ok: boolean;
  cacheKey: string;
  fetchedAt: string;
  purgedEntries?: number;
  mode: "purge";
  error?: string;
  source: "cache";
};

type AppShellCacheRefreshOptions = {
  purgeAll?: boolean;
};

type PageBlockLink = {
  id: string;
  collection: string;
  item: string;
  sort: number;
  slot?: string;
};

const DEFAULT_COLLECTION = "cms_pages";
const DEFAULT_FIELDS = [
  "id",
  "slug",
  "title",
  "status",
  "site_key",
  "seo_title",
  "seo_description",
  "layout_template_key",
  "blocks",
];
const DEFAULT_LAYOUT_COLLECTION = "cms_layout_templates";
const DEFAULT_LAYOUT_FIELDS = ["id", "template_key", "status", "site_key", "html", "css"];
const DEFAULT_PAGE_LAYOUT_FIELD = "layout_template_key";
const DEFAULT_LAYOUT_TEMPLATE_KEY_FIELD = "template_key";
const DEFAULT_LAYOUT_HTML_FIELD = "html";
const DEFAULT_LAYOUT_CSS_FIELD = "css";
const DEFAULT_SLUG = "home";
const DEFAULT_SLUG_FIELD = "slug";
const DEFAULT_SITE_KEY = "external";
const DEFAULT_USE_SLUG_FILTER = true;
const DEFAULT_CACHE_TTL_SECONDS = 900;
const DEFAULT_CACHE_KEY_PREFIX = "app-shell";
const DEFAULT_CACHE_SITE_SCOPE = "global";
const DEFAULT_CACHE_SLUG_SCOPE = "all";
const DEFAULT_ALLOW_RUNTIME_REFRESH = false;
const DEFAULT_DEBUG_LOGS = true;
const DEFAULT_TOKEN_REQUEST_MAX_ATTEMPTS = 3;
const DEFAULT_TOKEN_REQUEST_RETRY_BASE_MS = 250;
const DEFAULT_GRAPHQL_REQUEST_MAX_ATTEMPTS = 4;
const DEFAULT_GRAPHQL_REQUEST_RETRY_BASE_MS = 350;
const DEFAULT_ALLOW_CLIENT_HEADER_AUTH_FALLBACK = false;
const DEFAULT_SERVICE_BINDING_ENDPOINT = "https://graphql.internal/graphql";
const DEFAULT_LOCAL_FALLBACK_ENDPOINT = "http://localhost:8788/graphql";
const DEFAULT_DIRECTUS_TOKEN_URL =
  "https://auth.suncoast.systems/realms/external/protocol/openid-connect/token";
const PAGE_BLOCKS_COLLECTION = "cms_page_blocks";
const RICH_TEXT_BLOCK_COLLECTION = "cms_block_rich_text";
const HERO_BLOCK_COLLECTION = "cms_block_hero";

const identifierPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const templateSlotPattern = /\{\{\s*slot:([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}/g;
const TOKEN_EXPIRY_SAFETY_SECONDS = 30;
const RETRYABLE_TOKEN_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504, 522, 523, 524]);
const RETRYABLE_GRAPHQL_STATUS_CODES = new Set([408, 409, 425, 429, 500, 502, 503, 504, 522, 523, 524]);
let cachedAccessToken: { token: string; expiresAtEpoch: number } | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function asPositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return parsed;
}

function stringifyError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "Unknown error";
}

function isDebugLogsEnabled(): boolean {
  return asBoolean(process.env.DIRECTUS_DEBUG_LOGS, DEFAULT_DEBUG_LOGS);
}

function logDebug(event: string, details?: Record<string, unknown>): void {
  if (!isDebugLogsEnabled()) {
    return;
  }

  if (details) {
    console.log(`[directus-cache] ${event}`, details);
    return;
  }

  console.log(`[directus-cache] ${event}`);
}

function logError(event: string, error: unknown, details?: Record<string, unknown>): void {
  console.error(`[directus-cache] ${event}: ${stringifyError(error)}`, details ?? {});
}

function isTransientGraphQLErrorMessage(message: string): boolean {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("mismatched_schema") ||
    normalized.includes("catalog version mismatch") ||
    normalized.includes("catalog snapshot") ||
    normalized.includes("ddl occurred while processing") ||
    normalized.includes("too many requests") ||
    normalized.includes("rate limit") ||
    normalized.includes("timeout") ||
    normalized.includes("temporarily unavailable") ||
    normalized.includes("connection reset") ||
    normalized.includes("econnreset") ||
    normalized.includes("http 5")
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeIdentifier(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }

  return identifierPattern.test(value) ? value : fallback;
}

function sanitizeCacheKeySegment(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return fallback;
  }

  const sanitized = normalized
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");

  return sanitized.length > 0 ? sanitized : fallback;
}

function resolveCacheKey(queryConfig: CmsQueryConfig, explicitKey: string): string {
  const collectionScope = sanitizeCacheKeySegment(queryConfig.collection, DEFAULT_COLLECTION);
  const siteScope = sanitizeCacheKeySegment(queryConfig.siteKey, DEFAULT_CACHE_SITE_SCOPE);
  const slugScope = queryConfig.useSlugFilter
    ? sanitizeCacheKeySegment(queryConfig.slug, DEFAULT_CACHE_SLUG_SCOPE)
    : DEFAULT_CACHE_SLUG_SCOPE;

  if (!explicitKey) {
    return `${DEFAULT_CACHE_KEY_PREFIX}:${collectionScope}:${siteScope}:${slugScope}`;
  }

  return explicitKey
    .replaceAll("{collection}", collectionScope)
    .replaceAll("{site_key}", siteScope)
    .replaceAll("{site}", siteScope)
    .replaceAll("{slug}", slugScope)
    .replaceAll("{scope}", `${siteScope}:${slugScope}`);
}

function parseFields(csv: string | undefined): string[] {
  const rawFields = csv
    ?.split(",")
    .map((field) => field.trim())
    .filter((field) => field.length > 0) ?? [];

  const safeFields = rawFields.filter((field) => identifierPattern.test(field));
  return safeFields.length > 0 ? safeFields : DEFAULT_FIELDS;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return undefined;
}

function parseJsonIfString(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function readQueryConfig(): CmsQueryConfig {
  const collection = sanitizeIdentifier(
    process.env.DIRECTUS_CONTENT_COLLECTION,
    DEFAULT_COLLECTION,
  );
  const slugField = sanitizeIdentifier(
    process.env.DIRECTUS_CONTENT_SLUG_FIELD,
    DEFAULT_SLUG_FIELD,
  );

  return {
    collection,
    fields: parseFields(process.env.DIRECTUS_CONTENT_FIELDS),
    slug: process.env.DIRECTUS_CONTENT_SLUG ?? DEFAULT_SLUG,
    slugField,
    siteKey: (process.env.DIRECTUS_CONTENT_SITE_KEY ?? DEFAULT_SITE_KEY).trim(),
    useSlugFilter: asBoolean(
      process.env.DIRECTUS_CONTENT_USE_SLUG_FILTER,
      DEFAULT_USE_SLUG_FILTER,
    ),
  };
}

function readLayoutConfig(): CmsLayoutConfig {
  return {
    collection: sanitizeIdentifier(
      process.env.DIRECTUS_LAYOUT_COLLECTION,
      DEFAULT_LAYOUT_COLLECTION,
    ),
    fields: parseFields(process.env.DIRECTUS_LAYOUT_FIELDS ?? DEFAULT_LAYOUT_FIELDS.join(",")),
    pageLayoutField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_LAYOUT_FIELD,
      DEFAULT_PAGE_LAYOUT_FIELD,
    ),
    templateKeyField: sanitizeIdentifier(
      process.env.DIRECTUS_LAYOUT_TEMPLATE_KEY_FIELD,
      DEFAULT_LAYOUT_TEMPLATE_KEY_FIELD,
    ),
    htmlField: sanitizeIdentifier(process.env.DIRECTUS_LAYOUT_HTML_FIELD, DEFAULT_LAYOUT_HTML_FIELD),
    cssField: sanitizeIdentifier(process.env.DIRECTUS_LAYOUT_CSS_FIELD, DEFAULT_LAYOUT_CSS_FIELD),
  };
}

function readCacheConfig(queryConfig: CmsQueryConfig): CmsCacheConfig {
  const explicitKey = (process.env.DIRECTUS_CACHE_KEY ?? "").trim();
  const key = resolveCacheKey(queryConfig, explicitKey);

  return {
    key,
    ttlSeconds: asPositiveInteger(
      process.env.DIRECTUS_CACHE_TTL_SECONDS,
      DEFAULT_CACHE_TTL_SECONDS,
    ),
    allowRuntimeRefresh: asBoolean(
      process.env.DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH,
      DEFAULT_ALLOW_RUNTIME_REFRESH,
    ),
  };
}

function getRuntimeEnv():
  | {
      CACHE?: D1Database;
      GRAPHQL?: ServiceBindingFetcher;
    }
  | undefined {
  try {
    return getCloudflareContext().env as {
      CACHE?: D1Database;
      GRAPHQL?: ServiceBindingFetcher;
    };
  } catch {
    return undefined;
  }
}

function getCacheDatabase(): D1Database | undefined {
  return getRuntimeEnv()?.CACHE;
}

function getGraphQLServiceBinding(): ServiceBindingFetcher | undefined {
  return getRuntimeEnv()?.GRAPHQL;
}

async function fetchDirectusAccessToken(): Promise<string> {
  const clientId = (process.env.DIRECTUS_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.DIRECTUS_CLIENT_SECRET ?? "").trim();
  const tokenUrl = (
    process.env.DIRECTUS_AUTH_TOKEN_URL ?? DEFAULT_DIRECTUS_TOKEN_URL
  ).trim();

  if (!clientId || !clientSecret) {
    throw new Error(
      "DIRECTUS_CLIENT_ID and DIRECTUS_CLIENT_SECRET are required for GraphQL bearer token auth.",
    );
  }

  if (!tokenUrl) {
    throw new Error(
      "DIRECTUS_AUTH_TOKEN_URL is required for GraphQL bearer token auth.",
    );
  }

  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && now < cachedAccessToken.expiresAtEpoch) {
    logDebug("token_cache_hit");
    return cachedAccessToken.token;
  }

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
  });

  const audience = (process.env.DIRECTUS_AUTH_AUDIENCE ?? "").trim();
  const scope = (process.env.DIRECTUS_AUTH_SCOPE ?? "").trim();
  const maxAttempts = Math.min(
    5,
    asPositiveInteger(
      process.env.DIRECTUS_TOKEN_REQUEST_MAX_ATTEMPTS,
      DEFAULT_TOKEN_REQUEST_MAX_ATTEMPTS,
    ),
  );
  const retryBaseMs = asPositiveInteger(
    process.env.DIRECTUS_TOKEN_REQUEST_RETRY_BASE_MS,
    DEFAULT_TOKEN_REQUEST_RETRY_BASE_MS,
  );
  if (audience) {
    body.set("audience", audience);
  }
  if (scope) {
    body.set("scope", scope);
  }

  logDebug("token_request_start", {
    tokenUrl,
    hasAudience: Boolean(audience),
    hasScope: Boolean(scope),
  });

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
    });

    if (!response.ok) {
      const text = await response.text();
      const retryable =
        attempt < maxAttempts && RETRYABLE_TOKEN_STATUS_CODES.has(response.status);

      logError("token_request_failed", new Error(`HTTP ${response.status}`), {
        status: response.status,
        body: text.slice(0, 500),
        tokenUrl,
        attempt,
        maxAttempts,
        retryable,
      });

      if (retryable) {
        const backoffMs = retryBaseMs * 2 ** (attempt - 1);
        logDebug("token_request_retry_scheduled", {
          nextAttempt: attempt + 1,
          maxAttempts,
          backoffMs,
        });
        await wait(backoffMs);
        continue;
      }

      throw new Error(
        `Token request failed with HTTP ${response.status}: ${text || response.statusText}`,
      );
    }

    const payload = (await response.json()) as TokenPayload;
    if (!payload.access_token) {
      throw new Error("Token response did not include access_token.");
    }

    const expiresIn = Math.max(60, Number(payload.expires_in ?? 300));
    cachedAccessToken = {
      token: payload.access_token,
      expiresAtEpoch: now + expiresIn - TOKEN_EXPIRY_SAFETY_SECONDS,
    };
    logDebug("token_request_success", { expiresIn, attempt, maxAttempts });
    return payload.access_token;
  }

  throw new Error("Token request failed after retry attempts.");
}

async function buildHeaders(): Promise<{
  headers: HeadersInit;
  authMode: RequestAuthMode;
  hasClientHeaders: boolean;
}> {
  const clientId = (process.env.DIRECTUS_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.DIRECTUS_CLIENT_SECRET ?? "").trim();
  const allowClientHeaderAuthFallback = asBoolean(
    process.env.DIRECTUS_ALLOW_CLIENT_HEADER_AUTH_FALLBACK,
    DEFAULT_ALLOW_CLIENT_HEADER_AUTH_FALLBACK,
  );

  let accessToken: string | null = null;
  try {
    accessToken = await fetchDirectusAccessToken();
  } catch (error) {
    if (!allowClientHeaderAuthFallback || !clientId || !clientSecret) {
      throw error;
    }

    logError("token_request_fallback_to_client_headers", error, {
      allowClientHeaderAuthFallback,
      hasClientId: Boolean(clientId),
      hasClientSecret: Boolean(clientSecret),
    });
  }

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  let authMode: RequestAuthMode = "none";

  if (accessToken) {
    headers.authorization = `Bearer ${accessToken}`;
    authMode = "bearer";
  }

  // Keep legacy pass-through headers for compatibility with existing proxy behavior.
  if (clientId && clientSecret) {
    headers["x-client-id"] = clientId;
    headers["x-client-secret"] = clientSecret;
    if (authMode === "none") {
      authMode = "client-headers-only";
    }
  }

  return {
    headers,
    authMode,
    hasClientHeaders: Boolean(clientId && clientSecret),
  };
}

function buildReadItemsMutation(collection: string): { query: string; fieldName: string } {
  const suffix = collection.replace(/_/g, "");
  if (!identifierPattern.test(suffix)) {
    throw new Error(`Invalid Directus collection name '${collection}'.`);
  }
  const fieldName = `gravitee_directus_api_readitems${suffix.toLowerCase()}`;
  return {
    fieldName,
    query: `
      mutation ReadItems($input: json!) {
        ${fieldName}(input: $input)
      }
    `,
  };
}

function buildReadItemsInput(
  fields: string[],
  filter: Record<string, unknown>,
  options: {
    limit?: number;
    offset?: number;
    sort?: string;
  } = {},
): Record<string, unknown> {
  const limit = Math.max(1, Math.floor(options.limit ?? 1));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));

  const query: Record<string, string> = {
    filter: JSON.stringify(filter),
    limit: String(limit),
    fields: fields.join(","),
  };
  if (offset > 0) {
    query.offset = String(offset);
  }
  if (options.sort) {
    query.sort = options.sort;
  }

  return {
    query,
  };
}

function buildHomepageFilter(config: CmsQueryConfig): Record<string, unknown> {
  const filterClauses: Record<string, unknown>[] = [];
  if (config.useSlugFilter) {
    filterClauses.push({ [config.slugField]: { _eq: config.slug } });
  }
  filterClauses.push({ status: { _eq: "published" } });
  if (config.siteKey) {
    filterClauses.push({ site_key: { _eq: config.siteKey } });
  }
  return { _and: filterClauses };
}

async function executeGraphQL<TData>(
  query: string,
  variables: Record<string, unknown>,
): Promise<TData> {
  const configuredEndpoint = (process.env.DIRECTUS_GRAPHQL_ENDPOINT ?? "").trim();
  const serviceBindingTarget =
    configuredEndpoint || DEFAULT_SERVICE_BINDING_ENDPOINT;
  const fallbackTarget = configuredEndpoint || DEFAULT_LOCAL_FALLBACK_ENDPOINT;
  const serviceBinding = getGraphQLServiceBinding();
  const target = serviceBinding ? serviceBindingTarget : fallbackTarget;
  const maxAttempts = Math.min(
    8,
    asPositiveInteger(
      process.env.DIRECTUS_GRAPHQL_REQUEST_MAX_ATTEMPTS,
      DEFAULT_GRAPHQL_REQUEST_MAX_ATTEMPTS,
    ),
  );
  const retryBaseMs = asPositiveInteger(
    process.env.DIRECTUS_GRAPHQL_REQUEST_RETRY_BASE_MS,
    DEFAULT_GRAPHQL_REQUEST_RETRY_BASE_MS,
  );

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const authHeaders = await buildHeaders();
    const requestInit: RequestInit = {
      method: "POST",
      headers: authHeaders.headers,
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    };

    logDebug("graphql_request_start", {
      attempt,
      maxAttempts,
      hasServiceBinding: Boolean(serviceBinding),
      target,
      authMode: authHeaders.authMode,
      hasAuthorizationHeader: authHeaders.authMode === "bearer",
      hasClientHeaders: authHeaders.hasClientHeaders,
    });

    let response: Response;
    try {
      response = serviceBinding
        ? await serviceBinding.fetch(serviceBindingTarget, requestInit)
        : await fetch(fallbackTarget, requestInit);
    } catch (error) {
      const retryable = attempt < maxAttempts;
      logError("graphql_request_transport_failed", error, {
        attempt,
        maxAttempts,
        target,
        retryable,
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw error instanceof Error ? error : new Error(stringifyError(error));
    }

    logDebug("graphql_response_received", { status: response.status, attempt, maxAttempts });

    if (!response.ok) {
      const body = await response.text();
      const retryableStatus = RETRYABLE_GRAPHQL_STATUS_CODES.has(response.status);
      const retryable = retryableStatus && attempt < maxAttempts;

      if (response.status === 401) {
        // Force next attempt to mint a fresh token.
        cachedAccessToken = null;
      }

      const error = new Error(
        `GraphQL request failed with HTTP ${response.status}: ${body.slice(0, 400)}`,
      );
      lastError = error;
      logError("graphql_request_failed", error, {
        status: response.status,
        attempt,
        maxAttempts,
        target,
        retryable,
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw error;
    }

    let payload: GraphQLPayload<TData>;
    try {
      payload = (await response.json()) as GraphQLPayload<TData>;
    } catch (error) {
      const retryable = attempt < maxAttempts;
      logError("graphql_response_parse_failed", error, {
        attempt,
        maxAttempts,
        target,
        retryable,
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw error instanceof Error ? error : new Error("GraphQL response JSON parse failed.");
    }

    if (payload.errors?.length) {
      const message = payload.errors.map((entry) => entry.message).join("; ");
      const retryableError = payload.errors.some((entry) =>
        isTransientGraphQLErrorMessage(entry.message),
      );
      const retryable = retryableError && attempt < maxAttempts;
      const error = new Error(message);
      lastError = error;
      logError("graphql_response_errors", error, {
        attempt,
        maxAttempts,
        count: payload.errors.length,
        retryable,
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw error;
    }

    if (!payload.data) {
      const error = new Error("GraphQL response did not include data.");
      lastError = error;
      const retryable = attempt < maxAttempts;
      logError("graphql_response_missing_data", error, {
        attempt,
        maxAttempts,
        retryable,
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw error;
    }

    return payload.data;
  }

  throw lastError ?? new Error("GraphQL request failed after retry attempts.");
}

function extractRecordsFromResult(rawResult: unknown): Record<string, unknown>[] {
  const parsedResult = parseJsonIfString(rawResult);

  if (Array.isArray(parsedResult)) {
    return parsedResult.filter(isRecord);
  }

  if (!isRecord(parsedResult)) {
    return [];
  }

  const data = parseJsonIfString(parsedResult.data);
  if (Array.isArray(data)) {
    return data.filter(isRecord);
  }
  if (isRecord(data)) {
    return [data];
  }

  const result = parseJsonIfString(parsedResult.result);
  if (Array.isArray(result)) {
    return result.filter(isRecord);
  }
  if (isRecord(result)) {
    return [result];
  }

  return [parsedResult];
}

function extractRecordsFromPayload(
  payload: Record<string, unknown>,
  fieldName: string,
): Record<string, unknown>[] {
  return extractRecordsFromResult(payload[fieldName]);
}

function extractHomepageSections(blocksValue: unknown): AppShellSection[] {
  const parsedBlocks = parseJsonIfString(blocksValue);
  if (!Array.isArray(parsedBlocks)) {
    return [];
  }

  return parsedBlocks
    .map((block) => parseJsonIfString(block))
    .map((block) => {
      if (!isRecord(block)) {
        return null;
      }
      const slot = asOptionalString(block.slot) ?? asOptionalString(block.region);
      if (isRecord(block.item)) {
        const item = {
          ...(block.item as AppShellSection),
        };
        const resolvedSlot = slot ?? asOptionalString(item.slot) ?? asOptionalString(item.region);
        if (resolvedSlot) {
          item.slot = resolvedSlot;
        }
        return item;
      }
      const section = {
        ...(block as AppShellSection),
      };
      if (slot) {
        section.slot = slot;
      }
      return section;
    })
    .filter((block): block is AppShellSection => block !== null);
}

function asSortableNumber(value: unknown, fallback: number): number {
  const text = asOptionalString(value);
  if (!text) {
    return fallback;
  }

  const parsed = Number(text);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return parsed;
}

function toPageBlockLink(value: Record<string, unknown>): PageBlockLink | null {
  const collection = asOptionalString(value.collection)?.trim();
  const item = asOptionalString(value.item)?.trim();
  const slotRaw = asOptionalString(value.slot)?.trim().toLowerCase();

  if (!collection || !item) {
    return null;
  }

  return {
    id: asOptionalString(value.id) ?? `${collection}:${item}`,
    collection,
    item,
    sort: asSortableNumber(value.sort, Number.MAX_SAFE_INTEGER),
    slot: slotRaw && slotRaw.length > 0 ? slotRaw : undefined,
  };
}

function buildCollectionFilter(
  queryConfig: CmsQueryConfig,
  additionalClauses: Record<string, unknown>[],
): Record<string, unknown> {
  const clauses = [...additionalClauses];
  if (queryConfig.siteKey) {
    clauses.push({ site_key: { _eq: queryConfig.siteKey } });
  }
  if (queryConfig.useSlugFilter && queryConfig.slug) {
    clauses.push({ page_slug: { _eq: queryConfig.slug } });
  }
  return { _and: clauses };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderSectionHtml(section: AppShellSection): string {
  const title =
    asOptionalString(section.title) ??
    asOptionalString(section.headline);
  const subtitle = asOptionalString(section.subtitle) ?? asOptionalString(section.subheadline);
  const body = asOptionalString(section.body);
  const ctaUrl = asOptionalString(section.cta_url);
  const ctaLabel = asOptionalString(section.cta_label) ?? "Learn more";

  const parts: string[] = ['<article class="cms-section">'];
  if (title) {
    parts.push(`<h2>${escapeHtml(title)}</h2>`);
  }
  if (subtitle) {
    parts.push(`<p class="cms-section-subtitle">${escapeHtml(subtitle)}</p>`);
  }
  if (body) {
    parts.push(`<div class="cms-section-body">${body}</div>`);
  }
  if (ctaUrl) {
    parts.push(
      `<p class="cms-section-cta"><a href="${escapeHtml(ctaUrl)}">${escapeHtml(ctaLabel)}</a></p>`,
    );
  }
  parts.push("</article>");
  return parts.join("");
}

function resolveSlotName(section: AppShellSection): string {
  const candidate = (asOptionalString(section.slot) ?? asOptionalString(section.region) ?? "main")
    .trim()
    .toLowerCase();

  return /^[a-z_][a-z0-9_-]*$/.test(candidate) ? candidate : "main";
}

function renderHeroHtml(hero: AppShellSection | null): string {
  if (!hero) {
    return "";
  }

  const title = asOptionalString(hero.title) ?? "Home";
  const subtitle = asOptionalString(hero.subtitle);
  const body = asOptionalString(hero.body);

  const parts: string[] = ['<section class="cms-hero">'];
  parts.push(`<h1>${escapeHtml(title)}</h1>`);
  if (subtitle) {
    parts.push(`<p class="cms-hero-subtitle">${escapeHtml(subtitle)}</p>`);
  }
  if (body) {
    parts.push(`<div class="cms-hero-body">${body}</div>`);
  }
  parts.push("</section>");
  return parts.join("");
}

function buildSlotHtmlMap(
  hero: AppShellSection | null,
  sections: AppShellSection[],
): Record<string, string> {
  const slotMap: Record<string, string[]> = {};
  const pushSlot = (slot: string, html: string) => {
    if (!slotMap[slot]) {
      slotMap[slot] = [];
    }
    slotMap[slot].push(html);
  };

  const heroHtml = renderHeroHtml(hero);
  if (heroHtml) {
    pushSlot("hero", heroHtml);
  }

  sections.forEach((section) => {
    pushSlot(resolveSlotName(section), renderSectionHtml(section));
  });

  if (!slotMap.main) {
    slotMap.main = [];
  }
  if (!slotMap.hero && heroHtml) {
    slotMap.hero = [heroHtml];
  }

  return Object.fromEntries(
    Object.entries(slotMap).map(([slot, htmlList]) => [slot, htmlList.join("")]),
  );
}

function renderDefaultPageHtml(hero: AppShellSection | null, sections: AppShellSection[]): string {
  const slotMap = buildSlotHtmlMap(hero, sections);
  return `
    <main class="cms-page">
      ${slotMap.hero ?? ""}
      <section class="cms-main">${slotMap.main ?? ""}</section>
    </main>
  `.trim();
}

function renderLayoutTemplateHtml(
  templateHtml: string,
  hero: AppShellSection | null,
  sections: AppShellSection[],
): string {
  const slotMap = buildSlotHtmlMap(hero, sections);
  return templateHtml.replace(templateSlotPattern, (_, rawSlot: string) => {
    const slot = rawSlot.toLowerCase();
    return slotMap[slot] ?? "";
  });
}

async function fetchSingleCollectionRecord(
  collection: string,
  fields: string[],
  filter: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const mutation = buildReadItemsMutation(collection);
  const data = await executeGraphQL<Record<string, unknown>>(mutation.query, {
    input: buildReadItemsInput(fields, filter, { limit: 1 }),
  });
  const records = extractRecordsFromPayload(data, mutation.fieldName);
  return records[0] ?? null;
}

async function fetchCollectionRecords(
  collection: string,
  fields: string[],
  filter: Record<string, unknown>,
  options: {
    limit?: number;
    offset?: number;
    sort?: string;
  } = {},
): Promise<Record<string, unknown>[]> {
  const mutation = buildReadItemsMutation(collection);
  const data = await executeGraphQL<Record<string, unknown>>(mutation.query, {
    input: buildReadItemsInput(fields, filter, options),
  });
  return extractRecordsFromPayload(data, mutation.fieldName);
}

async function fetchCollectionRecordsPaged(
  collection: string,
  fields: string[],
  filter: Record<string, unknown>,
  options: {
    pageSize?: number;
    maxPages?: number;
    sort?: string;
  } = {},
): Promise<Record<string, unknown>[]> {
  const pageSize = Math.max(1, Math.min(500, Math.floor(options.pageSize ?? 200)));
  const maxPages = Math.max(1, Math.min(200, Math.floor(options.maxPages ?? 50)));

  const records: Record<string, unknown>[] = [];
  let offset = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const batch = await fetchCollectionRecords(collection, fields, filter, {
      limit: pageSize,
      offset,
      sort: options.sort,
    });
    records.push(...batch);

    if (batch.length < pageSize) {
      break;
    }
    offset += batch.length;
  }

  return records;
}

function dedupeStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter((value) => value.length > 0)));
}

async function fetchSectionsFromBlockCollections(
  queryConfig: CmsQueryConfig,
): Promise<{ hero: AppShellSection | null; sections: AppShellSection[] }> {
  const blockLinks = (
    await fetchCollectionRecordsPaged(
      PAGE_BLOCKS_COLLECTION,
      ["id", "collection", "item", "sort", "slot", "site_key", "page_slug"],
      buildCollectionFilter(queryConfig, []),
      {
        pageSize: 200,
        maxPages: 100,
      },
    )
  )
    .map(toPageBlockLink)
    .filter((block): block is PageBlockLink => block !== null)
    .sort((a, b) => {
      if (a.sort !== b.sort) {
        return a.sort - b.sort;
      }
      return a.id.localeCompare(b.id);
    });

  if (blockLinks.length === 0) {
    return { hero: null, sections: [] };
  }

  const richTextIds = dedupeStrings(
    blockLinks
      .filter((block) => block.collection === RICH_TEXT_BLOCK_COLLECTION)
      .map((block) => block.item),
  );
  const richTextIdSet = new Set(richTextIds);
  const heroIds = dedupeStrings(
    blockLinks
      .filter((block) => block.collection === HERO_BLOCK_COLLECTION)
      .map((block) => block.item),
  );
  const heroIdSet = new Set(heroIds);

  const richTextMap = new Map<string, Record<string, unknown>>();
  if (richTextIds.length > 0) {
    const richTextRecords = await fetchCollectionRecordsPaged(
      RICH_TEXT_BLOCK_COLLECTION,
      ["id", "status", "sort", "body", "site_key", "page_slug", "refresh_target"],
      buildCollectionFilter(queryConfig, [
        { status: { _eq: "published" } },
      ]),
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    richTextRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      if (id && richTextIdSet.has(id)) {
        richTextMap.set(id, record);
      }
    });
  }

  const heroMap = new Map<string, Record<string, unknown>>();
  if (heroIds.length > 0) {
    const heroRecords = await fetchCollectionRecordsPaged(
      HERO_BLOCK_COLLECTION,
      [
        "id",
        "status",
        "sort",
        "headline",
        "subheadline",
        "cta_label",
        "cta_url",
        "site_key",
        "page_slug",
        "refresh_target",
      ],
      buildCollectionFilter(queryConfig, [
        { status: { _eq: "published" } },
      ]),
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    heroRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      if (id && heroIdSet.has(id)) {
        heroMap.set(id, record);
      }
    });
  }

  let hero: AppShellSection | null = null;
  const sections: AppShellSection[] = [];

  blockLinks.forEach((block) => {
    const configuredSlot = block.slot;
    if (block.collection === HERO_BLOCK_COLLECTION) {
      const record = heroMap.get(block.item);
      if (!record) {
        return;
      }

      const sectionSlot = configuredSlot ?? "hero";
      const heroSection: AppShellSection = {
        ...record,
        id: asOptionalString(record.id) ?? block.item,
        title: asOptionalString(record.headline),
        subtitle: asOptionalString(record.subheadline),
        cta_label: asOptionalString(record.cta_label),
        cta_url: asOptionalString(record.cta_url),
        slot: sectionSlot,
      };

      if (sectionSlot === "hero" && !hero) {
        hero = heroSection;
      } else {
        sections.push(heroSection);
      }
      return;
    }

    if (block.collection === RICH_TEXT_BLOCK_COLLECTION) {
      const record = richTextMap.get(block.item);
      if (!record) {
        return;
      }

      sections.push({
        ...record,
        id: asOptionalString(record.id) ?? block.item,
        body: asOptionalString(record.body),
        slot: configuredSlot ?? "main",
      });
    }
  });

  return { hero, sections };
}

async function fetchLayoutTemplateRecord(
  layoutConfig: CmsLayoutConfig,
  templateKey: string,
  siteKey: string,
): Promise<Record<string, unknown> | null> {
  const baseClauses: Record<string, unknown>[] = [
    { [layoutConfig.templateKeyField]: { _eq: templateKey } },
    { status: { _eq: "published" } },
  ];

  if (siteKey) {
    const siteSpecific = await fetchSingleCollectionRecord(layoutConfig.collection, layoutConfig.fields, {
      _and: [...baseClauses, { site_key: { _eq: siteKey } }],
    });
    if (siteSpecific) {
      return siteSpecific;
    }
  }

  return fetchSingleCollectionRecord(layoutConfig.collection, layoutConfig.fields, {
    _and: [...baseClauses, { site_key: { _null: true } }],
  });
}

async function fetchOriginContent(
  queryConfig: CmsQueryConfig,
  cacheConfig: CmsCacheConfig,
): Promise<AppShellContent> {
  const layoutConfig = readLayoutConfig();
  logDebug("origin_fetch_start", {
    collection: queryConfig.collection,
    slug: queryConfig.slug,
    siteKey: queryConfig.siteKey,
  });

  const pageMutation = buildReadItemsMutation(queryConfig.collection);
  const data = await executeGraphQL<Record<string, unknown>>(pageMutation.query, {
    input: buildReadItemsInput(queryConfig.fields, buildHomepageFilter(queryConfig), {
      limit: 1,
    }),
  });
  const pageRecords = extractRecordsFromPayload(data, pageMutation.fieldName);
  const record = pageRecords[0] ?? null;

  if (!record) {
    logDebug("origin_fetch_no_record", {
      collection: queryConfig.collection,
      slug: queryConfig.slug,
      siteKey: queryConfig.siteKey,
    });
    throw new Error(`Homepage content not found for slug '${queryConfig.slug}'.`);
  }

  const pageHero: AppShellSection = {
    id: asOptionalString(record.id) ?? queryConfig.slug,
    slug: asOptionalString(record.slug) ?? queryConfig.slug,
    title: asOptionalString(record.title) ?? "Home",
    subtitle: asOptionalString(record.seo_title),
    body: asOptionalString(record.seo_description),
    status: asOptionalString(record.status),
    blocks: record.blocks,
  };
  let hero: AppShellSection = pageHero;
  let sections = extractHomepageSections(record.blocks);

  if (sections.length === 0) {
    try {
      const fallbackBlocks = await fetchSectionsFromBlockCollections(queryConfig);
      if (fallbackBlocks.hero) {
        hero = {
          ...pageHero,
          ...fallbackBlocks.hero,
          title: asOptionalString(fallbackBlocks.hero.title) ?? pageHero.title,
          subtitle: asOptionalString(fallbackBlocks.hero.subtitle) ?? pageHero.subtitle,
          body: asOptionalString(fallbackBlocks.hero.body) ?? pageHero.body,
        };
      }
      if (fallbackBlocks.sections.length > 0) {
        sections = fallbackBlocks.sections;
      }

      logDebug("origin_blocks_fallback_result", {
        cacheKey: cacheConfig.key,
        sections: sections.length,
        usedFallbackHero: Boolean(fallbackBlocks.hero),
      });
    } catch (error) {
      logError("origin_blocks_fallback_failed", error, {
        cacheKey: cacheConfig.key,
        slug: queryConfig.slug,
        siteKey: queryConfig.siteKey,
      });
    }
  }

  const layoutTemplateKey = asOptionalString(record[layoutConfig.pageLayoutField]);
  let renderedHtml = "";
  let renderedCss: string | undefined;

  if (layoutTemplateKey) {
    const templateRecord = await fetchLayoutTemplateRecord(
      layoutConfig,
      layoutTemplateKey,
      queryConfig.siteKey,
    );
    const templateHtml = templateRecord
      ? asOptionalString(templateRecord[layoutConfig.htmlField])
      : undefined;
    const templateCss = templateRecord
      ? asOptionalString(templateRecord[layoutConfig.cssField])
      : undefined;

    if (templateHtml) {
      renderedHtml = renderLayoutTemplateHtml(templateHtml, hero, sections);
      renderedCss = templateCss;
    } else {
      logDebug("layout_template_missing_or_invalid", {
        layoutTemplateKey,
        siteKey: queryConfig.siteKey,
      });
    }
  }

  if (!renderedHtml) {
    renderedHtml = renderDefaultPageHtml(hero, sections);
  }

  return {
    collection: queryConfig.collection,
    hero,
    sections,
    renderedHtml,
    renderedCss,
    layoutTemplateKey: layoutTemplateKey ?? undefined,
    fetchedAt: new Date().toISOString(),
    source: "origin",
    cacheKey: cacheConfig.key,
    cacheState: "origin",
  };
}

export async function fetchAppShellOriginContent(): Promise<AppShellContent> {
  const queryConfig = readQueryConfig();
  const cacheConfig = readCacheConfig(queryConfig);

  try {
    return await fetchOriginContent(queryConfig, cacheConfig);
  } catch (error) {
    logError("origin_fetch_failed", error, {
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      siteKey: queryConfig.siteKey,
    });
    return {
      collection: queryConfig.collection,
      hero: null,
      sections: [],
      renderedHtml: "",
      fetchedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : "Unable to load content from origin.",
      source: "origin",
      cacheKey: cacheConfig.key,
      cacheState: "miss",
    };
  }
}

function sanitizeCachedContent(
  raw: unknown,
  queryConfig: CmsQueryConfig,
  cacheConfig: CmsCacheConfig,
): AppShellContent {
  if (!isRecord(raw)) {
    throw new Error("Cached payload is malformed.");
  }

  const heroCandidate = raw.hero;
  const hero = isRecord(heroCandidate) ? (heroCandidate as AppShellSection) : null;

  const sectionsCandidate = raw.sections;
  const sections = Array.isArray(sectionsCandidate)
    ? (sectionsCandidate.filter(isRecord) as AppShellSection[])
    : [];

  const fetchedAt = typeof raw.fetchedAt === "string" ? raw.fetchedAt : new Date().toISOString();
  const renderedHtml = typeof raw.renderedHtml === "string" ? raw.renderedHtml : "";
  const renderedCss = typeof raw.renderedCss === "string" ? raw.renderedCss : undefined;
  const layoutTemplateKey =
    typeof raw.layoutTemplateKey === "string" ? raw.layoutTemplateKey : undefined;

  return {
    collection: queryConfig.collection,
    hero,
    sections,
    renderedHtml,
    renderedCss,
    layoutTemplateKey,
    fetchedAt,
    source: "cache",
    cacheKey: cacheConfig.key,
    cacheState: "hit-fresh",
  };
}

async function ensureCacheTable(db: D1Database): Promise<void> {
  await db
    .prepare(`
      CREATE TABLE IF NOT EXISTS cms_cache (
        cache_key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )
    `)
    .run();
}

async function readCache(db: D1Database, cacheKey: string): Promise<CacheRow | null> {
  await ensureCacheTable(db);

  return db
    .prepare(`
      SELECT payload, fetched_at, expires_at
      FROM cms_cache
      WHERE cache_key = ?1
      LIMIT 1
    `)
    .bind(cacheKey)
    .first<CacheRow>();
}

async function writeCache(
  db: D1Database,
  cacheKey: string,
  content: AppShellContent,
  ttlSeconds: number,
): Promise<{ fetchedAt: string; expiresAt: string }> {
  await ensureCacheTable(db);

  const now = Math.floor(Date.now() / 1000);
  const expiresAtEpoch = now + ttlSeconds;
  const payload = JSON.stringify({
    collection: content.collection,
    hero: content.hero,
    sections: content.sections,
    renderedHtml: content.renderedHtml,
    renderedCss: content.renderedCss,
    layoutTemplateKey: content.layoutTemplateKey,
    fetchedAt: content.fetchedAt,
  });

  await db
    .prepare(`
      INSERT INTO cms_cache (cache_key, payload, fetched_at, expires_at)
      VALUES (?1, ?2, ?3, ?4)
      ON CONFLICT(cache_key) DO UPDATE SET
        payload = excluded.payload,
        fetched_at = excluded.fetched_at,
        expires_at = excluded.expires_at
    `)
    .bind(cacheKey, payload, now, expiresAtEpoch)
    .run();

  return {
    fetchedAt: new Date(now * 1000).toISOString(),
    expiresAt: new Date(expiresAtEpoch * 1000).toISOString(),
  };
}

function extractAffectedRows(result: unknown): number | undefined {
  if (!isRecord(result)) {
    return undefined;
  }

  const meta = result.meta;
  if (!isRecord(meta)) {
    return undefined;
  }

  const changes = meta.changes;
  if (typeof changes !== "number" || !Number.isFinite(changes)) {
    return undefined;
  }

  return changes;
}

async function purgeCacheTable(db: D1Database): Promise<number | undefined> {
  await ensureCacheTable(db);
  const result = await db.prepare("DELETE FROM cms_cache").run();
  return extractAffectedRows(result);
}

export async function purgeAppShellCache(): Promise<AppShellCachePurgeResult> {
  const queryConfig = readQueryConfig();
  const cacheConfig = readCacheConfig(queryConfig);
  const db = getCacheDatabase();

  if (!db) {
    logDebug("purge_skipped_missing_cache_binding", { cacheKey: cacheConfig.key });
    return {
      ok: false,
      cacheKey: cacheConfig.key,
      fetchedAt: new Date().toISOString(),
      mode: "purge",
      error: "D1 CACHE binding is missing.",
      source: "cache",
    };
  }

  try {
    const purgedEntries = await purgeCacheTable(db);
    logDebug("purge_success", { cacheKey: cacheConfig.key, purgedEntries });
    return {
      ok: true,
      cacheKey: cacheConfig.key,
      fetchedAt: new Date().toISOString(),
      purgedEntries,
      mode: "purge",
      source: "cache",
    };
  } catch (error) {
    logError("purge_failed", error, { cacheKey: cacheConfig.key });
    return {
      ok: false,
      cacheKey: cacheConfig.key,
      fetchedAt: new Date().toISOString(),
      mode: "purge",
      error: error instanceof Error ? error.message : "Unknown purge error.",
      source: "cache",
    };
  }
}

export async function refreshAppShellCache(
  options: AppShellCacheRefreshOptions = {},
): Promise<AppShellCacheRefreshResult> {
  const queryConfig = readQueryConfig();
  const cacheConfig = readCacheConfig(queryConfig);
  const db = getCacheDatabase();
  const purgeAll = options.purgeAll === true;
  let purgedEntries: number | undefined;
  const mode: AppShellCacheRefreshResult["mode"] = purgeAll
    ? "purge-and-refresh"
    : "refresh";

  if (!db) {
    logDebug("refresh_skipped_missing_cache_binding", { cacheKey: cacheConfig.key });
    return {
      ok: false,
      cacheKey: cacheConfig.key,
      fetchedAt: new Date().toISOString(),
      mode,
      error: "D1 CACHE binding is missing.",
      source: "origin",
    };
  }

  try {
    if (purgeAll) {
      purgedEntries = await purgeCacheTable(db);
      logDebug("refresh_purge_before_seed", {
        cacheKey: cacheConfig.key,
        purgedEntries,
      });
    }

    logDebug("refresh_start", { cacheKey: cacheConfig.key, mode });
    const originContent = await fetchOriginContent(queryConfig, cacheConfig);
    const cacheTimestamps = await writeCache(
      db,
      cacheConfig.key,
      originContent,
      cacheConfig.ttlSeconds,
    );

    logDebug("refresh_success", {
      cacheKey: cacheConfig.key,
      fetchedAt: cacheTimestamps.fetchedAt,
      expiresAt: cacheTimestamps.expiresAt,
    });
    return {
      ok: true,
      cacheKey: cacheConfig.key,
      fetchedAt: cacheTimestamps.fetchedAt,
      expiresAt: cacheTimestamps.expiresAt,
      purgedEntries,
      mode,
      source: "origin",
    };
  } catch (error) {
    logError("refresh_failed", error, { cacheKey: cacheConfig.key });
    return {
      ok: false,
      cacheKey: cacheConfig.key,
      fetchedAt: new Date().toISOString(),
      purgedEntries,
      mode,
      error: error instanceof Error ? error.message : "Unknown refresh error.",
      source: "origin",
    };
  }
}

function cacheMissResponse(
  queryConfig: CmsQueryConfig,
  cacheConfig: CmsCacheConfig,
  reason: string,
): AppShellContent {
  return {
    collection: queryConfig.collection,
    hero: null,
    sections: [],
    renderedHtml: "",
    fetchedAt: new Date().toISOString(),
    error: reason,
    source: "cache",
    cacheKey: cacheConfig.key,
    cacheState: "miss",
  };
}

export async function fetchAppShellContent(): Promise<AppShellContent> {
  const queryConfig = readQueryConfig();
  const cacheConfig = readCacheConfig(queryConfig);
  const db = getCacheDatabase();
  logDebug("content_fetch_start", {
    cacheKey: cacheConfig.key,
    allowRuntimeRefresh: cacheConfig.allowRuntimeRefresh,
    hasCacheBinding: Boolean(db),
  });

  if (!db) {
    if (!cacheConfig.allowRuntimeRefresh) {
      return cacheMissResponse(
        queryConfig,
        cacheConfig,
        "Cache binding is not configured and runtime refresh is disabled.",
      );
    }

    try {
      return await fetchOriginContent(queryConfig, cacheConfig);
    } catch (error) {
      logError("content_fetch_origin_fallback_failed", error, {
        cacheKey: cacheConfig.key,
      });
      return cacheMissResponse(
        queryConfig,
        cacheConfig,
        error instanceof Error ? error.message : "Unable to load content from origin.",
      );
    }
  }

  const cached = await readCache(db, cacheConfig.key);
  const now = Math.floor(Date.now() / 1000);
  logDebug("cache_lookup_result", {
    cacheKey: cacheConfig.key,
    hit: Boolean(cached),
  });

  if (cached) {
    try {
      const cachedContent = sanitizeCachedContent(
        JSON.parse(cached.payload),
        queryConfig,
        cacheConfig,
      );
      const stale = cached.expires_at <= now;

      if (!stale) {
        logDebug("cache_hit_fresh", { cacheKey: cacheConfig.key });
        return {
          ...cachedContent,
          cacheState: "hit-fresh",
          expiresAt: new Date(cached.expires_at * 1000).toISOString(),
        };
      }

      if (!cacheConfig.allowRuntimeRefresh) {
        logDebug("cache_hit_stale_runtime_refresh_disabled", {
          cacheKey: cacheConfig.key,
        });
        return {
          ...cachedContent,
          cacheState: "hit-stale",
          expiresAt: new Date(cached.expires_at * 1000).toISOString(),
          error:
            "Serving stale cached content. Runtime refresh is disabled; use scheduled refresh.",
        };
      }

      try {
        logDebug("cache_hit_stale_refresh_attempt", { cacheKey: cacheConfig.key });
        const refreshed = await refreshAppShellCache();
        if (refreshed.ok) {
          const latest = await readCache(db, cacheConfig.key);
          if (latest) {
            const latestContent = sanitizeCachedContent(
              JSON.parse(latest.payload),
              queryConfig,
              cacheConfig,
            );
            return {
              ...latestContent,
              cacheState: "hit-fresh",
              expiresAt: new Date(latest.expires_at * 1000).toISOString(),
            };
          }
        }
      } catch {
        // keep stale cached payload as fallback
        logDebug("cache_hit_stale_refresh_threw", { cacheKey: cacheConfig.key });
      }

      logDebug("cache_hit_stale_fallback", { cacheKey: cacheConfig.key });
      return {
        ...cachedContent,
        cacheState: "hit-stale",
        expiresAt: new Date(cached.expires_at * 1000).toISOString(),
      };
    } catch (error) {
      logError("cache_hit_parse_failed", error, { cacheKey: cacheConfig.key });
      return cacheMissResponse(
        queryConfig,
        cacheConfig,
        error instanceof Error ? error.message : "Failed to parse cached payload.",
      );
    }
  }

  if (!cacheConfig.allowRuntimeRefresh) {
    logDebug("cache_miss_runtime_refresh_disabled", { cacheKey: cacheConfig.key });
    return cacheMissResponse(
      queryConfig,
      cacheConfig,
      "Content cache is empty. Trigger /api/cache/refresh before serving users.",
    );
  }

  const refreshed = await refreshAppShellCache();
  if (!refreshed.ok) {
    logDebug("cache_miss_refresh_failed", {
      cacheKey: cacheConfig.key,
      error: refreshed.error ?? "Unknown refresh error",
    });
    return cacheMissResponse(
      queryConfig,
      cacheConfig,
      refreshed.error ?? "Unable to refresh content from origin.",
    );
  }

  const seeded = await readCache(db, cacheConfig.key);
  if (!seeded) {
    logDebug("cache_miss_refresh_succeeded_but_no_row", { cacheKey: cacheConfig.key });
    return cacheMissResponse(
      queryConfig,
      cacheConfig,
      "Cache refresh completed but no cached record was found.",
    );
  }

  const content = sanitizeCachedContent(JSON.parse(seeded.payload), queryConfig, cacheConfig);
  logDebug("cache_miss_refresh_seeded", {
    cacheKey: cacheConfig.key,
    expiresAt: new Date(seeded.expires_at * 1000).toISOString(),
  });
  return {
    ...content,
    cacheState: "hit-fresh",
    expiresAt: new Date(seeded.expires_at * 1000).toISOString(),
  };
}
