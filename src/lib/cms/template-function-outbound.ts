import { requestChangelog, unavailableChangelogResult, normalizeChangelogQuery } from "./changelog-feed";

const OUTBOUND_DESCRIPTOR_KEY = "__suncoastCmsTemplateFunctionOutbound";
const CMS_UPDATES_SERVICE = "cms_updates";
const CMS_PRODUCTS_SERVICE = "cms_products";
const CMS_CHANGELOG_SERVICE = "cms_changelog";
const CMS_UPDATES_ACTION = "gravitee_cms_content_resolver_api_list_cms_updates_updates_get";
const CMS_PRODUCTS_ACTION = "gravitee_cms_content_resolver_api_list_cms_products_products_get";
const CMS_UPDATES_TIMEOUT_MS = 5_000;
const CMS_UPDATES_MAX_RESPONSE_BYTES = 1_048_576;
const CMS_UPDATES_PAGE_SIZE = 5;
const CMS_UPDATES_DEFAULT_LIMIT = CMS_UPDATES_PAGE_SIZE;
const CMS_UPDATES_MAX_CONFIGURED_LIMIT = 100;
const CMS_UPDATES_MAX_OFFSET = 100_000;
const CMS_PRODUCTS_DEFAULT_LIMIT = 12;
const CMS_PRODUCTS_MAX_LIMIT = 50;
const SERVICE_AUTHENTICATION = "service";
const USER_OR_SERVICE_AUTHENTICATION = "user-or-service";

export type TemplateFunctionOutboundAuthentication =
  | typeof SERVICE_AUTHENTICATION
  | typeof USER_OR_SERVICE_AUTHENTICATION;

const CMS_UPDATES_MUTATION = `
  mutation SearchCmsUpdates($input: json) {
    ${CMS_UPDATES_ACTION}(input: $input)
  }
`;

const CMS_PRODUCTS_MUTATION = `
  mutation ListCmsProducts($input: json) {
    ${CMS_PRODUCTS_ACTION}(input: $input)
  }
`;

type PageContext = {
  slug?: unknown;
  languageCode?: unknown;
  path?: unknown;
  url?: unknown;
  query?: unknown;
  params?: unknown;
};

type OutboundLogDetails = {
  event: string;
  service: string;
  tokenKey?: string;
  authentication?: string;
  credentialSource?: "user" | "service";
  durationMs?: number;
  cacheHit?: boolean;
  hasCategory?: boolean;
  hasTag?: boolean;
  hasSearch?: boolean;
  categoryValueCount?: number;
  tagValueCount?: number;
  searchValueCount?: number;
  limit?: number;
  offset?: number;
  itemCount?: number;
  total?: number;
  code?: string;
  status?: number;
};

export type TemplateFunctionOutboundContext = {
  page: Record<string, unknown>;
  authorization?: string;
  templateHtml?: string;
};

export type TemplateFunctionOutboundDependencies = {
  executeGraphQL?: (
    query: string,
    variables: Record<string, unknown>,
    options: {
      timeoutMs: number;
      maxResponseBytes: number;
      requireJson: true;
      rejectRedirects: true;
      sanitizeErrors: true;
      authorization?: string;
    },
  ) => Promise<Record<string, unknown>>;
  requestChangelog?: typeof requestChangelog;
  logInfo?: (details: OutboundLogDetails) => void;
  logError?: (details: OutboundLogDetails) => void;
};

class OutboundRequestError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super(code);
    this.name = "OutboundRequestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asBearerAuthorization(value: unknown): string | undefined {
  const candidate = asNonEmptyString(value);
  return candidate && /^Bearer\s+\S+$/i.test(candidate) ? candidate : undefined;
}

function normalizeAuthenticationMode(
  value: unknown,
): TemplateFunctionOutboundAuthentication | undefined {
  if (value === undefined || value === null || value === "") {
    return SERVICE_AUTHENTICATION;
  }
  return value === SERVICE_AUTHENTICATION || value === USER_OR_SERVICE_AUTHENTICATION
    ? value
    : undefined;
}

function buildOutboundExecutionOptions(
  authentication: TemplateFunctionOutboundAuthentication,
  context: TemplateFunctionOutboundContext,
): Parameters<NonNullable<TemplateFunctionOutboundDependencies["executeGraphQL"]>>[2] {
  const userAuthorization = authentication === USER_OR_SERVICE_AUTHENTICATION
    ? asBearerAuthorization(context.authorization)
    : undefined;
  return {
    timeoutMs: CMS_UPDATES_TIMEOUT_MS,
    maxResponseBytes: CMS_UPDATES_MAX_RESPONSE_BYTES,
    requireJson: true,
    rejectRedirects: true,
    sanitizeErrors: true,
    ...(userAuthorization ? { authorization: userAuthorization } : {}),
  };
}

function valueCount(value: unknown): number {
  if (Array.isArray(value)) {
    return value.length;
  }
  return value === undefined ? 0 : 1;
}

function describeOutboundQuery(query: Record<string, unknown>): Pick<
  OutboundLogDetails,
  "hasCategory" | "hasTag" | "hasSearch" | "categoryValueCount" | "tagValueCount" | "searchValueCount" | "limit" | "offset"
> {
  return {
    hasCategory: query.category !== undefined,
    hasTag: query.tag !== undefined,
    hasSearch: query.q !== undefined,
    categoryValueCount: valueCount(query.category),
    tagValueCount: valueCount(query.tag),
    searchValueCount: valueCount(query.q),
    ...(typeof query.limit === "number" ? { limit: query.limit } : {}),
    ...(typeof query.offset === "number" ? { offset: query.offset } : {}),
  };
}

function describeOutboundResult(result: unknown): Pick<OutboundLogDetails, "itemCount" | "total"> {
  if (!isRecord(result)) {
    return {};
  }
  const pagination = isRecord(result.pagination) ? result.pagination : {};
  return {
    ...(Array.isArray(result.items) ? { itemCount: result.items.length } : {}),
    ...(typeof pagination.total === "number" ? { total: pagination.total } : {}),
  };
}

async function executeOutboundGraphQL(
  query: string,
  variables: Record<string, unknown>,
  authentication: TemplateFunctionOutboundAuthentication,
  context: TemplateFunctionOutboundContext,
  executeGraphQL: NonNullable<TemplateFunctionOutboundDependencies["executeGraphQL"]>,
): Promise<Record<string, unknown>> {
  return executeGraphQL(
    query,
    variables,
    buildOutboundExecutionOptions(authentication, context),
  );
}

function readPath(value: unknown, path: string): unknown {
  let current = value;
  for (const segment of path.split(".").filter(Boolean)) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

function buildRequestRoot(page: Record<string, unknown>): Record<string, unknown> {
  const normalizedPage: PageContext = page;
  return {
    page: normalizedPage,
    request: {
      path: normalizedPage.path,
      url: normalizedPage.url,
      query: isRecord(normalizedPage.query) ? normalizedPage.query : {},
      params: isRecord(normalizedPage.params) ? normalizedPage.params : {},
      languageCode: normalizedPage.languageCode,
    },
  };
}

function stringifyInterpolatedValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === "string").join(",");
  }
  return "";
}

function resolveRequestTemplateValue(
  value: unknown,
  page: Record<string, unknown>,
): unknown {
  if (typeof value !== "string") {
    return value;
  }

  const root = buildRequestRoot(page);
  const exact = value.match(/^\s*\{\{\s*@root\.(page|request)\.([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}\s*$/);
  if (exact) {
    return readPath(root, `${exact[1]}.${exact[2]}`);
  }

  return value.replace(
    /\{\{\s*@root\.(page|request)\.([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/g,
    (_match, scope: string, path: string) => stringifyInterpolatedValue(
      readPath(root, `${scope}.${path}`),
    ),
  );
}

function normalizeTextFilter(value: unknown, field: "category" | "tag" | "q"): string | string[] | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const maximumLength = field === "q" ? 200 : 100;
  if (typeof value === "string") {
    const normalized = value.trim();
    if (!normalized) {
      return undefined;
    }
    if (normalized.length > maximumLength) {
      throw new OutboundRequestError(`invalid_${field}`);
    }
    return normalized;
  }
  if (
    Array.isArray(value)
    && value.length <= 20
    && value.every((item) => (
      typeof item === "string"
      && item.trim().length > 0
      && item.trim().length <= maximumLength
    ))
  ) {
    return value.map((item) => (item as string).trim());
  }
  throw new OutboundRequestError(`invalid_${field}`);
}

function normalizeSafeInteger(
  value: unknown,
  field: "limit" | "offset",
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const parsed = typeof value === "number"
    ? value
    : typeof value === "string" && /^\d+$/.test(value.trim())
      ? Number(value)
      : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new OutboundRequestError(`invalid_${field}`);
  }
  return parsed;
}

function buildCmsUpdatesQuery(
  configuredQuery: Record<string, unknown>,
  page: Record<string, unknown>,
): Record<string, unknown> {
  const allowedKeys = new Set(["category", "tag", "q", "limit", "offset"]);
  const forbiddenKey = Object.keys(configuredQuery).find((key) => !allowedKeys.has(key));
  if (forbiddenKey) {
    throw new OutboundRequestError("unsupported_query_field");
  }

  const category = normalizeTextFilter(
    resolveRequestTemplateValue(configuredQuery.category, page),
    "category",
  );
  const tag = normalizeTextFilter(
    resolveRequestTemplateValue(configuredQuery.tag, page),
    "tag",
  );
  const q = normalizeTextFilter(
    resolveRequestTemplateValue(configuredQuery.q, page),
    "q",
  );
  const limit = normalizeSafeInteger(
    resolveRequestTemplateValue(configuredQuery.limit, page),
    "limit",
    CMS_UPDATES_DEFAULT_LIMIT,
    1,
    CMS_UPDATES_MAX_CONFIGURED_LIMIT,
  );
  const offset = normalizeSafeInteger(
    resolveRequestTemplateValue(configuredQuery.offset, page),
    "offset",
    0,
    0,
    CMS_UPDATES_MAX_OFFSET,
  );

  return {
    ...(category !== undefined ? { category } : {}),
    ...(tag !== undefined ? { tag } : {}),
    ...(q !== undefined ? { q } : {}),
    limit: Math.min(limit, CMS_UPDATES_PAGE_SIZE),
    offset,
  };
}

function normalizeScopeKey(value: unknown, field: "app_key" | "site_key"): string {
  const normalized = asNonEmptyString(value);
  const maximumLength = field === "app_key" ? 80 : 64;
  if (
    !normalized
    || normalized.length > maximumLength
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized)
  ) {
    throw new OutboundRequestError(`invalid_${field}`);
  }
  return normalized;
}

function buildCmsProductsQuery(
  configuredQuery: Record<string, unknown>,
  page: Record<string, unknown>,
): Record<string, unknown> {
  const allowedKeys = new Set(["app_key", "site_key", "release_channel", "limit"]);
  const forbiddenKey = Object.keys(configuredQuery).find((key) => !allowedKeys.has(key));
  if (forbiddenKey) {
    throw new OutboundRequestError("unsupported_query_field");
  }

  const appKey = normalizeScopeKey(
    resolveRequestTemplateValue(configuredQuery.app_key, page),
    "app_key",
  );
  const siteKey = normalizeScopeKey(
    resolveRequestTemplateValue(configuredQuery.site_key, page),
    "site_key",
  );
  const releaseChannel = asNonEmptyString(
    resolveRequestTemplateValue(configuredQuery.release_channel, page),
  );
  if (releaseChannel !== "preview" && releaseChannel !== "prod") {
    throw new OutboundRequestError("invalid_release_channel");
  }
  const limit = normalizeSafeInteger(
    resolveRequestTemplateValue(configuredQuery.limit, page),
    "limit",
    CMS_PRODUCTS_DEFAULT_LIMIT,
    1,
    CMS_PRODUCTS_MAX_LIMIT,
  );

  return {
    app_key: appKey,
    site_key: siteKey,
    release_channel: releaseChannel,
    limit,
  };
}

function emptyCmsUpdatesResult(query: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    items: [],
    pagination: {
      count: 0,
      total: 0,
      limit: typeof query.limit === "number" ? query.limit : CMS_UPDATES_DEFAULT_LIMIT,
      offset: typeof query.offset === "number" ? query.offset : 0,
    },
  };
}

function emptyCmsProductsResult(): Record<string, unknown> {
  return {
    ok: false,
    items: [],
    featured: [],
    currently_building: null,
  };
}

function extractCmsUpdatesResult(
  data: unknown,
  query: Record<string, unknown>,
): Record<string, unknown> {
  if (!isRecord(data)) {
    throw new OutboundRequestError("invalid_graphql_response");
  }
  let result = data[CMS_UPDATES_ACTION];
  if (typeof result === "string") {
    try {
      result = JSON.parse(result) as unknown;
    } catch {
      throw new OutboundRequestError("invalid_action_json");
    }
  }
  if (!isRecord(result)) {
    throw new OutboundRequestError("missing_action_result");
  }
  if (!Array.isArray(result.items) || !isRecord(result.pagination)) {
    throw new OutboundRequestError("invalid_action_result");
  }

  const limit = typeof query.limit === "number" ? query.limit : CMS_UPDATES_DEFAULT_LIMIT;
  const offset = typeof query.offset === "number" ? query.offset : 0;
  const items = result.items.slice(0, limit);
  const total = result.pagination.total;
  if (
    !Number.isSafeInteger(total)
    || (total as number) < 0
    || (items.length > 0 && (total as number) < offset + items.length)
  ) {
    throw new OutboundRequestError("invalid_action_pagination");
  }

  return {
    ...result,
    items,
    pagination: {
      ...result.pagination,
      count: items.length,
      total,
      limit,
      offset,
    },
  };
}

async function callCmsUpdates(
  configuredQuery: Record<string, unknown>,
  authentication: TemplateFunctionOutboundAuthentication,
  context: TemplateFunctionOutboundContext,
  executeGraphQL: NonNullable<TemplateFunctionOutboundDependencies["executeGraphQL"]>,
): Promise<{ result: unknown; query: Record<string, unknown> }> {
  const query = buildCmsUpdatesQuery(configuredQuery, context.page);
  try {
    const data = await executeOutboundGraphQL(
      CMS_UPDATES_MUTATION,
      { input: { query } },
      authentication,
      context,
      executeGraphQL,
    );
    return { result: extractCmsUpdatesResult(data, query), query };
  } catch {
    throw new OutboundRequestError("service_request_failed");
  }
}

function extractCmsProductsResult(data: unknown, limit: number): Record<string, unknown> {
  if (!isRecord(data)) {
    throw new OutboundRequestError("invalid_graphql_response");
  }
  let result = data[CMS_PRODUCTS_ACTION];
  if (typeof result === "string") {
    try {
      result = JSON.parse(result) as unknown;
    } catch {
      throw new OutboundRequestError("invalid_action_json");
    }
  }
  if (
    !isRecord(result)
    || result.ok !== true
    || !Array.isArray(result.items)
    || !Array.isArray(result.featured)
    || (result.currently_building !== null && !isRecord(result.currently_building))
  ) {
    throw new OutboundRequestError("invalid_action_result");
  }
  return {
    ok: true,
    items: result.items.slice(0, limit),
    featured: result.featured.slice(0, limit),
    currently_building: result.currently_building,
  };
}

async function callCmsProducts(
  configuredQuery: Record<string, unknown>,
  authentication: TemplateFunctionOutboundAuthentication,
  context: TemplateFunctionOutboundContext,
  executeGraphQL: NonNullable<TemplateFunctionOutboundDependencies["executeGraphQL"]>,
): Promise<{ result: unknown; query: Record<string, unknown> }> {
  const query = buildCmsProductsQuery(configuredQuery, context.page);
  try {
    const data = await executeOutboundGraphQL(
      CMS_PRODUCTS_MUTATION,
      { input: { query } },
      authentication,
      context,
      executeGraphQL,
    );
    return {
      result: extractCmsProductsResult(data, query.limit as number),
      query,
    };
  } catch {
    throw new OutboundRequestError("service_request_failed");
  }
}

export function createTemplateFunctionOutboundDescriptor(
  functionConfig: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const outbound = isRecord(functionConfig.outbound) ? functionConfig.outbound : undefined;
  if (!outbound) {
    return undefined;
  }
  const allowedKeys = new Set(["service", "authentication", "query"]);
  if (Object.keys(outbound).some((key) => !allowedKeys.has(key))) {
    return undefined;
  }
  const service = asNonEmptyString(outbound.service);
  const authentication = normalizeAuthenticationMode(outbound.authentication);
  if ((service !== CMS_UPDATES_SERVICE && service !== CMS_PRODUCTS_SERVICE && service !== CMS_CHANGELOG_SERVICE) || !authentication || !isRecord(outbound.query) ||
      ((service === CMS_CHANGELOG_SERVICE || service === CMS_PRODUCTS_SERVICE) && authentication !== SERVICE_AUTHENTICATION)) {
    return undefined;
  }
  return {
    [OUTBOUND_DESCRIPTOR_KEY]: {
      service,
      authentication,
      query: outbound.query,
    },
  };
}

export function containsTemplateFunctionOutboundDescriptor(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsTemplateFunctionOutboundDescriptor);
  }
  if (!isRecord(value)) {
    return false;
  }
  if (isRecord(value[OUTBOUND_DESCRIPTOR_KEY])) {
    return true;
  }
  return Object.values(value).some(containsTemplateFunctionOutboundDescriptor);
}

function collectOutboundDescriptorPaths(
  value: unknown,
  path: string[] = [],
): string[] {
  if (!isRecord(value)) {
    return [];
  }
  if (isRecord(value[OUTBOUND_DESCRIPTOR_KEY])) {
    return [path.join(".")];
  }
  return Object.entries(value).flatMap(([key, child]) => collectOutboundDescriptorPaths(
    child,
    [...path, key],
  ));
}

export function templateReferencesTemplateFunctionOutbound(
  template: string,
  system: Record<string, unknown>,
): boolean {
  return collectOutboundDescriptorPaths(system).some((path) => {
    if (!path) {
      return false;
    }
    const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(
      String.raw`\{\{[\s\S]*?(?:@root\.)?system\.${escapedPath}(?:[.\s}\[])`,
    ).test(template);
  });
}

export async function resolveTemplateFunctionOutboundValues(
  value: unknown,
  context: TemplateFunctionOutboundContext,
  dependencies: TemplateFunctionOutboundDependencies,
  memo = new Map<string, Promise<unknown>>(),
  tokenKey?: string,
): Promise<unknown> {
  if (Array.isArray(value)) {
    return Promise.all(value.map((item) => resolveTemplateFunctionOutboundValues(
      item,
      context,
      dependencies,
      memo,
      tokenKey,
    )));
  }
  if (!isRecord(value)) {
    return value;
  }

  const descriptor = value[OUTBOUND_DESCRIPTOR_KEY];
  if (isRecord(descriptor)) {
    const service = asNonEmptyString(descriptor.service) ?? "forbidden";
    const authentication = normalizeAuthenticationMode(descriptor.authentication);
    const configuredQuery = isRecord(descriptor.query) ? descriptor.query : {};
    let resolvedQuery: Record<string, unknown> = {};
    const startedAt = Date.now();
    if (service === CMS_CHANGELOG_SERVICE) {
      // Avoid an outbound request on blocks that do not reference this system token.
      if (context.templateHtml !== undefined && tokenKey?.startsWith("system.") &&
          !context.templateHtml.includes(tokenKey)) return undefined;
      try {
        if (authentication !== SERVICE_AUTHENTICATION) throw new OutboundRequestError("forbidden_authentication_mode");
        const input = Object.fromEntries(Object.entries(configuredQuery).map(([key, val]) => [key, resolveRequestTemplateValue(val, context.page)]));
        resolvedQuery = normalizeChangelogQuery(input);
        const key = JSON.stringify({ service, query: resolvedQuery });
        let pending = memo.get(key);
        const cacheHit = Boolean(pending);
        if (!pending) {
          // Fixed public feed; no user or service credentials are forwarded.
          pending = (dependencies.requestChangelog ?? requestChangelog)(resolvedQuery);
          memo.set(key, pending);
        }
        const result = await pending;
        dependencies.logInfo?.({ event: "template_function_outbound_success", service, tokenKey, authentication, cacheHit,
          durationMs: Date.now() - startedAt, ...describeOutboundResult(result) });
        return result;
      } catch {
        dependencies.logError?.({ event: "template_function_outbound_failed", service, tokenKey, code: "service_request_failed", durationMs: Date.now() - startedAt });
        return unavailableChangelogResult(resolvedQuery);
      }
    }
    if (service === CMS_PRODUCTS_SERVICE) {
      // The product function is globally registered for this site/channel, but
      // only homepage blocks that reference its token should execute it.
      if (
        context.templateHtml !== undefined
        && tokenKey?.startsWith("system.")
        && !context.templateHtml.includes(tokenKey)
      ) {
        return undefined;
      }
      try {
        if (authentication !== SERVICE_AUTHENTICATION) {
          throw new OutboundRequestError("forbidden_authentication_mode");
        }
        if (!dependencies.executeGraphQL) {
          throw new OutboundRequestError("service_executor_unavailable");
        }
        resolvedQuery = buildCmsProductsQuery(configuredQuery, context.page);
        const memoKey = JSON.stringify({ service, authentication, query: resolvedQuery });
        let pending = memo.get(memoKey);
        const cacheHit = Boolean(pending);
        dependencies.logInfo?.({
          event: "template_function_outbound_start",
          service,
          tokenKey,
          authentication,
          credentialSource: "service",
          cacheHit,
          limit: resolvedQuery.limit as number,
        });
        if (!pending) {
          pending = callCmsProducts(
            configuredQuery,
            authentication,
            context,
            dependencies.executeGraphQL,
          ).then(({ result }) => result);
          memo.set(memoKey, pending);
        }
        const result = await pending;
        dependencies.logInfo?.({
          event: "template_function_outbound_success",
          service,
          tokenKey,
          authentication,
          credentialSource: "service",
          cacheHit,
          durationMs: Date.now() - startedAt,
          ...describeOutboundResult(result),
        });
        return result;
      } catch (error) {
        const outboundError = error instanceof OutboundRequestError
          ? error
          : new OutboundRequestError("unexpected_error");
        dependencies.logError?.({
          event: "template_function_outbound_failed",
          service,
          tokenKey,
          ...(authentication ? { authentication } : {}),
          credentialSource: "service",
          durationMs: Date.now() - startedAt,
          code: outboundError.code,
        });
        return emptyCmsProductsResult();
      }
    }
    try {
      if (service !== CMS_UPDATES_SERVICE) {
        throw new OutboundRequestError("forbidden_service");
      }
      if (!authentication) {
        throw new OutboundRequestError("forbidden_authentication_mode");
      }
      if (!dependencies.executeGraphQL) {
        throw new OutboundRequestError("service_executor_unavailable");
      }
      resolvedQuery = buildCmsUpdatesQuery(configuredQuery, context.page);
      const credentialSource = authentication === USER_OR_SERVICE_AUTHENTICATION
        && asBearerAuthorization(context.authorization)
        ? "user"
        : "service";
      const memoKey = JSON.stringify({ service, authentication, query: resolvedQuery });
      let pending = memo.get(memoKey);
      const cacheHit = Boolean(pending);
      dependencies.logInfo?.({
        event: "template_function_outbound_start",
        service,
        tokenKey,
        authentication,
        credentialSource,
        cacheHit,
        ...describeOutboundQuery(resolvedQuery),
      });
      if (!pending) {
        pending = callCmsUpdates(
          configuredQuery,
          authentication,
          context,
          dependencies.executeGraphQL,
        )
          .then(({ result }) => result);
        memo.set(memoKey, pending);
      }
      const result = await pending;
      dependencies.logInfo?.({
        event: "template_function_outbound_success",
        service,
        tokenKey,
        authentication,
        credentialSource,
        cacheHit,
        durationMs: Date.now() - startedAt,
        ...describeOutboundResult(result),
      });
      return result;
    } catch (error) {
      const outboundError = error instanceof OutboundRequestError
        ? error
        : new OutboundRequestError("unexpected_error");
      dependencies.logError?.({
        event: "template_function_outbound_failed",
        service,
        tokenKey,
        ...(authentication ? { authentication } : {}),
        credentialSource: authentication === USER_OR_SERVICE_AUTHENTICATION
          && asBearerAuthorization(context.authorization)
          ? "user"
          : "service",
        durationMs: Date.now() - startedAt,
        code: outboundError.code,
        ...(outboundError.status ? { status: outboundError.status } : {}),
      });
      return emptyCmsUpdatesResult(resolvedQuery);
    }
  }

  const entries = await Promise.all(Object.entries(value).map(async ([key, child]) => [
    key,
    await resolveTemplateFunctionOutboundValues(
      child,
      context,
      dependencies,
      memo,
      tokenKey ? `${tokenKey}.${key}` : key,
    ),
  ] as const));
  return Object.fromEntries(entries);
}

export const templateFunctionOutboundTestConstants = {
  action: CMS_UPDATES_ACTION,
  productsAction: CMS_PRODUCTS_ACTION,
  timeoutMs: CMS_UPDATES_TIMEOUT_MS,
  maxResponseBytes: CMS_UPDATES_MAX_RESPONSE_BYTES,
  pageSize: CMS_UPDATES_PAGE_SIZE,
};
