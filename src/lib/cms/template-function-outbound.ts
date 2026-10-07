import type { ServiceBindingFetcher } from "./directus/types";

const OUTBOUND_DESCRIPTOR_KEY = "__suncoastCmsTemplateFunctionOutbound";
const CMS_UPDATES_SERVICE = "cms_updates";
const CMS_UPDATES_GRAPHQL_TARGET = "https://graphql.internal/graphql";
const CMS_UPDATES_ACTION = "gravitee_cms_content_resolver_api_list_cms_updates_updates_get";
const CMS_UPDATES_TIMEOUT_MS = 5_000;
const CMS_UPDATES_MAX_RESPONSE_BYTES = 1_048_576;
const CMS_UPDATES_DEFAULT_LIMIT = 20;
const CMS_UPDATES_MAX_LIMIT = 100;
const CMS_UPDATES_MAX_OFFSET = 100_000;

const CMS_UPDATES_MUTATION = `
  mutation SearchCmsUpdates($input: json) {
    ${CMS_UPDATES_ACTION}(input: $input)
  }
`;

type PageContext = {
  slug?: unknown;
  languageCode?: unknown;
  path?: unknown;
  url?: unknown;
  query?: unknown;
};

type OutboundLogDetails = {
  event: string;
  service: string;
  tokenKey?: string;
  code?: string;
  status?: number;
};

export type TemplateFunctionOutboundContext = {
  page: Record<string, unknown>;
  authorization?: string;
};

export type TemplateFunctionOutboundDependencies = {
  graphql?: ServiceBindingFetcher;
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

function isBearerAuthorization(value: unknown): value is string {
  return typeof value === "string" && /^Bearer\s+\S+$/i.test(value.trim());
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

function normalizeTextFilter(value: unknown, field: "category" | "q"): string | string[] | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value === "string") {
    return value;
  }
  if (
    Array.isArray(value)
    && value.length <= 20
    && value.every((item) => typeof item === "string")
  ) {
    return value;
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
  const allowedKeys = new Set(["category", "q", "limit", "offset"]);
  const forbiddenKey = Object.keys(configuredQuery).find((key) => !allowedKeys.has(key));
  if (forbiddenKey) {
    throw new OutboundRequestError("unsupported_query_field");
  }

  const category = normalizeTextFilter(
    resolveRequestTemplateValue(configuredQuery.category, page),
    "category",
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
    CMS_UPDATES_MAX_LIMIT,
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
    ...(q !== undefined ? { q } : {}),
    limit,
    offset,
  };
}

function emptyCmsUpdatesResult(query: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    items: [],
    pagination: {
      total: 0,
      limit: typeof query.limit === "number" ? query.limit : CMS_UPDATES_DEFAULT_LIMIT,
      offset: typeof query.offset === "number" ? query.offset : 0,
    },
  };
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json") && !contentType.includes("+json")) {
    throw new OutboundRequestError("non_json_response", response.status);
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > CMS_UPDATES_MAX_RESPONSE_BYTES) {
    throw new OutboundRequestError("response_too_large", response.status);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new OutboundRequestError("missing_response_body", response.status);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > CMS_UPDATES_MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new OutboundRequestError("response_too_large", response.status);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    throw new OutboundRequestError("invalid_json_response", response.status);
  }
}

function extractCmsUpdatesResult(payload: unknown): unknown {
  if (!isRecord(payload)) {
    throw new OutboundRequestError("invalid_graphql_response");
  }
  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    throw new OutboundRequestError("graphql_errors");
  }
  const data = isRecord(payload.data) ? payload.data : undefined;
  let result = data?.[CMS_UPDATES_ACTION];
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
  return result;
}

async function callCmsUpdates(
  configuredQuery: Record<string, unknown>,
  context: TemplateFunctionOutboundContext,
  graphql: ServiceBindingFetcher,
): Promise<{ result: unknown; query: Record<string, unknown> }> {
  const query = buildCmsUpdatesQuery(configuredQuery, context.page);
  const headers = new Headers({
    accept: "application/json",
    "content-type": "application/json",
  });
  if (isBearerAuthorization(context.authorization)) {
    headers.set("authorization", context.authorization.trim());
  }

  let response: Response;
  try {
    response = await graphql.fetch(CMS_UPDATES_GRAPHQL_TARGET, {
      method: "POST",
      headers,
      body: JSON.stringify({
        query: CMS_UPDATES_MUTATION,
        variables: { input: { query } },
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(CMS_UPDATES_TIMEOUT_MS),
    });
  } catch (error) {
    throw new OutboundRequestError(
      error instanceof DOMException && error.name === "TimeoutError"
        ? "timeout"
        : "transport_error",
    );
  }
  if (!response.ok) {
    throw new OutboundRequestError("upstream_http_error", response.status);
  }
  return { result: extractCmsUpdatesResult(await readBoundedJson(response)), query };
}

export function createTemplateFunctionOutboundDescriptor(
  functionConfig: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const outbound = isRecord(functionConfig.outbound) ? functionConfig.outbound : undefined;
  if (!outbound) {
    return undefined;
  }
  const allowedKeys = new Set(["service", "query"]);
  if (Object.keys(outbound).some((key) => !allowedKeys.has(key))) {
    return undefined;
  }
  const service = asNonEmptyString(outbound.service);
  if (service !== CMS_UPDATES_SERVICE || !isRecord(outbound.query)) {
    return undefined;
  }
  return {
    [OUTBOUND_DESCRIPTOR_KEY]: {
      service,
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
    const configuredQuery = isRecord(descriptor.query) ? descriptor.query : {};
    let resolvedQuery: Record<string, unknown> = {};
    try {
      if (service !== CMS_UPDATES_SERVICE) {
        throw new OutboundRequestError("forbidden_service");
      }
      if (!dependencies.graphql) {
        throw new OutboundRequestError("service_binding_unavailable");
      }
      resolvedQuery = buildCmsUpdatesQuery(configuredQuery, context.page);
      const memoKey = JSON.stringify({ service, query: resolvedQuery });
      let pending = memo.get(memoKey);
      if (!pending) {
        pending = callCmsUpdates(configuredQuery, context, dependencies.graphql)
          .then(({ result }) => result);
        memo.set(memoKey, pending);
      }
      return await pending;
    } catch (error) {
      const outboundError = error instanceof OutboundRequestError
        ? error
        : new OutboundRequestError("unexpected_error");
      dependencies.logError?.({
        event: "template_function_outbound_failed",
        service,
        tokenKey,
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
  target: CMS_UPDATES_GRAPHQL_TARGET,
  timeoutMs: CMS_UPDATES_TIMEOUT_MS,
  maxResponseBytes: CMS_UPDATES_MAX_RESPONSE_BYTES,
};
