import { getCloudflareContext } from "@opennextjs/cloudflare";
import { keycloakTokenUrlForRealm, resolveKeycloakRealmFromEnv } from "@lib/auth/keycloakRealm";
import type { ServiceBindingFetcher } from "@lib/cms/directus/types";

export const runtime = "nodejs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DEFAULT_PROXY_ENDPOINT = "https://graphql.internal";
const DEFAULT_PROXY_GRAPHQL_PATH = "/graphql";
const DEFAULT_MEDIA_PROXY_ASSET_PATH_PREFIX = "/directus/assets";
const DEFAULT_MEDIA_FETCH_ACTION = "";
const DEFAULT_MEDIA_FETCH_ACTION_CANDIDATES = [
  "gravitee_directus_image_action_api_hasura_actions_fetch_image_post",
  "gravitee_directus_image_action_api_directus_image_action_hasura_actions_fetch_image_post",
  "gravitee_directus_image_action_api_directus_image_action_fetch_image_post",
  "gravitee_directus_image_action_api_fetch_image_post",
  "gravitee_directus_image_action_api_fetch_image_fetch_image_post",
  "gravitee_directus_image_action_api_fetchimage",
  "gravitee_directus_image_action_api_hasurafetchimage",
];
const MEDIA_FETCH_HTTP_FALLBACK_PATHS = [
  "/directus-image-action/fetch-image",
  "/directus-image-action/hasura/actions/fetch-image",
  "/fetch-image/fetch-image",
  "/fetch-image",
];
const MUTATION_FIELD_NOT_FOUND_PATTERN = /field '([^']+)' not found in type:\s*'mutation_root'/i;
const DEFAULT_CACHE_CONTROL = "public, max-age=31536000, immutable";
const DEFAULT_TOKEN_URL = keycloakTokenUrlForRealm(resolveKeycloakRealmFromEnv());
const DEFAULT_FETCH_TIMEOUT_SECONDS = 20;
const DEFAULT_FETCH_MAX_BYTES = 52428800;
const FETCH_MAX_BYTES_HARD_LIMIT = 104857600;
const TOKEN_EXPIRY_SAFETY_SECONDS = 30;
const DEFAULT_TOKEN_REQUEST_TIMEOUT_MS = 6000;
const ACTION_DISCOVERY_COOLDOWN_MS = 60_000;
const RETRYABLE_UPSTREAM_ACTION_HTTP_PATTERN = /Upstream HTTP (401|404|405|408|409|415|422|429|5\d{2})\b/i;

let cachedAccessToken: { token: string; expiresAtEpoch: number } | null = null;
let inFlightAccessTokenRequest: Promise<string | null> | null = null;
let discoveredFetchActionName: string | null = null;
let lastActionDiscoveryAttemptMs = 0;

type RouteParams = {
  assetPath?: string[];
};

type RouteContext = {
  params: Promise<RouteParams>;
};

type RuntimeEnv = {
  GRAPHQL?: ServiceBindingFetcher;
  MEDIA?: R2Bucket;
};

type TokenPayload = {
  access_token?: string;
  expires_in?: number;
};

type GraphQLErrorPayload = {
  message?: string;
};

type GraphQLActionPayload<TData> = {
  data?: TData;
  errors?: GraphQLErrorPayload[];
};

type GraphQLMutationIntrospectionPayload = GraphQLActionPayload<{
  __schema?: {
    mutationType?: {
      fields?: Array<{
        name?: string;
      }>;
    };
  };
}>;

type FetchImageActionResult = {
  ok?: boolean;
  source_url?: string;
  content_type?: string;
  content_length?: number;
  sha256?: string;
  etag?: string | null;
  cache_control?: string | null;
  last_modified?: string | null;
  base64?: string | null;
  data_url?: string | null;
};

type ByteRange = {
  start: number;
  end: number;
};

type ActionAttemptResult =
  | {
      ok: true;
      payload: FetchImageActionResult;
    }
  | {
      ok: false;
      message: string;
      missingField: boolean;
    };

function getRuntimeEnv(): RuntimeEnv {
  try {
    return (getCloudflareContext().env ?? {}) as RuntimeEnv;
  } catch {
    return {};
  }
}

function normalizeCacheControl(value: string | null): string {
  const configured = (process.env.DIRECTUS_MEDIA_CACHE_CONTROL ?? "").trim();
  if (configured.length > 0) {
    return configured;
  }
  const upstream = (value ?? "").trim();
  if (upstream.length > 0) {
    return upstream;
  }
  return DEFAULT_CACHE_CONTROL;
}

function asPositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function normalizeProxyBaseUrl(): string {
  const configured = (process.env.DIRECTUS_MEDIA_PROXY_ENDPOINT ?? "").trim();
  if (configured.length > 0) {
    return configured;
  }
  return DEFAULT_PROXY_ENDPOINT;
}

function normalizeGraphQLEndpoint(): string {
  const base = normalizeProxyBaseUrl();
  const trimmed = base.trim();
  if (!trimmed) {
    return `${DEFAULT_PROXY_ENDPOINT}${DEFAULT_PROXY_GRAPHQL_PATH}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (!parsed.pathname || parsed.pathname === "/") {
      parsed.pathname = DEFAULT_PROXY_GRAPHQL_PATH;
    }
    return parsed.toString();
  } catch {
    const withoutTrailingSlash = trimmed.replace(/\/+$/, "");
    return `${withoutTrailingSlash}${DEFAULT_PROXY_GRAPHQL_PATH}`;
  }
}

function parseActionNames(raw: string): string[] {
  const candidateNames = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  candidateNames.forEach((candidate) => {
    if (!IDENTIFIER_PATTERN.test(candidate)) {
      throw new Error(`Invalid DIRECTUS_MEDIA_FETCH_IMAGE_ACTION '${candidate}'.`);
    }
  });

  return candidateNames;
}

function dedupePreserveOrder(values: string[]): string[] {
  const uniqueValues = new Set<string>();
  const deduped: string[] = [];
  values.forEach((value) => {
    if (uniqueValues.has(value)) {
      return;
    }
    uniqueValues.add(value);
    deduped.push(value);
  });
  return deduped;
}

function resolveFetchActionCandidates(): string[] {
  const configuredRaw = (
    process.env.DIRECTUS_MEDIA_FETCH_IMAGE_ACTION ?? DEFAULT_MEDIA_FETCH_ACTION
  ).trim();

  const configured = configuredRaw.length > 0 ? parseActionNames(configuredRaw) : [];
  const discovered = discoveredFetchActionName ? [discoveredFetchActionName] : [];
  return dedupePreserveOrder([
    ...discovered,
    ...configured,
    ...DEFAULT_MEDIA_FETCH_ACTION_CANDIDATES,
  ]);
}

function isMissingMutationFieldError(message: string, attemptedField?: string): boolean {
  const match = message.match(MUTATION_FIELD_NOT_FOUND_PATTERN);
  if (!match) {
    return false;
  }
  if (!attemptedField) {
    return true;
  }
  return (match[1] ?? "").toLowerCase() === attemptedField.toLowerCase();
}

function scoreDiscoveredActionName(name: string): number {
  const value = name.toLowerCase();
  let score = 0;
  if (value.startsWith("gravitee_directus_image_action_")) {
    score += 100;
  }
  if (value.includes("hasura_actions_fetch_image")) {
    score += 60;
  }
  if (value.includes("directus_image_action_fetch_image")) {
    score += 50;
  }
  if (value.includes("fetch_image")) {
    score += 40;
  }
  if (value.includes("fetchimage")) {
    score += 40;
  }
  if (value.includes("hasurafetchimage")) {
    score += 20;
  }
  if (value.endsWith("_post")) {
    score += 10;
  }
  return score;
}

function isRetryableActionFailure(actionName: string, message: string): boolean {
  const normalizedName = actionName.toLowerCase();
  if (
    normalizedName.includes("hasurafetchimage") ||
    normalizedName.includes("hasura_actions_fetch_image")
  ) {
    // This endpoint expects a Hasura action envelope and commonly rejects generic payloads.
    if (RETRYABLE_UPSTREAM_ACTION_HTTP_PATTERN.test(message) || /unprocessable entity/i.test(message)) {
      return true;
    }
  }
  return RETRYABLE_UPSTREAM_ACTION_HTTP_PATTERN.test(message);
}

function normalizeProxyApiBaseUrl(): string {
  const base = normalizeProxyBaseUrl().trim();
  if (base.length === 0) {
    return DEFAULT_PROXY_ENDPOINT;
  }

  try {
    const parsed = new URL(base);
    if (parsed.pathname.endsWith(DEFAULT_PROXY_GRAPHQL_PATH)) {
      parsed.pathname = parsed.pathname.slice(0, -DEFAULT_PROXY_GRAPHQL_PATH.length) || "/";
    }
    const normalized = parsed.toString();
    return normalized.replace(/\/+$/, "");
  } catch {
    return base.replace(/\/graphql\/?$/i, "").replace(/\/+$/, "");
  }
}

function normalizeMediaProxyAssetPathPrefix(): string {
  const configured = (process.env.DIRECTUS_MEDIA_PROXY_ASSET_PATH_PREFIX ?? "").trim();
  const candidate = configured || DEFAULT_MEDIA_PROXY_ASSET_PATH_PREFIX;
  const normalized = candidate.replace(/\/+$/, "");
  if (!normalized.startsWith("/")) {
    throw new Error(
      `Invalid DIRECTUS_MEDIA_PROXY_ASSET_PATH_PREFIX '${candidate}'. Expected a leading '/'.`,
    );
  }
  return normalized;
}

function resolveFetchActionHttpFallbackUrls(): string[] {
  const base = normalizeProxyApiBaseUrl();
  return dedupePreserveOrder(
    MEDIA_FETCH_HTTP_FALLBACK_PATHS.map((path) => {
      try {
        return new URL(path, `${base}/`).toString();
      } catch {
        const normalizedBase = base.replace(/\/+$/, "");
        return `${normalizedBase}${path}`;
      }
    }),
  );
}

function readFetchTimeoutSeconds(): number {
  return Math.min(
    120,
    Math.max(
      1,
      asPositiveInteger(
        process.env.DIRECTUS_MEDIA_FETCH_TIMEOUT_SECONDS,
        DEFAULT_FETCH_TIMEOUT_SECONDS,
      ),
    ),
  );
}

function readFetchMaxBytes(): number {
  return Math.min(
    FETCH_MAX_BYTES_HARD_LIMIT,
    Math.max(
      1024,
      asPositiveInteger(
        process.env.DIRECTUS_MEDIA_FETCH_MAX_BYTES,
        DEFAULT_FETCH_MAX_BYTES,
      ),
    ),
  );
}

function buildGraphQLMutation(actionName: string): string {
  return `mutation FetchImage($input: json!) { fetchImage: ${actionName}(input: $input) }`;
}

function buildActionQueryObject(searchParams: URLSearchParams): Record<string, string> {
  const query: Record<string, string> = {};
  searchParams.forEach((value, key) => {
    query[key] = value;
  });
  return query;
}

function normalizeActionPayload(value: unknown): FetchImageActionResult | null {
  if (!value) {
    return null;
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return normalizeActionPayload(parsed);
    } catch {
      return null;
    }
  }

  if (typeof value !== "object") {
    return null;
  }

  return value as FetchImageActionResult;
}

function decodeBase64(base64Value: string): ArrayBuffer {
  const normalized = base64Value.replace(/\s+/g, "");
  const binary = atob(normalized);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return buffer;
}

async function fetchServiceAccessToken(): Promise<string | null> {
  const clientId = (process.env.DIRECTUS_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.DIRECTUS_CLIENT_SECRET ?? "").trim();
  const tokenUrl = (process.env.DIRECTUS_AUTH_TOKEN_URL ?? DEFAULT_TOKEN_URL).trim();
  if (!clientId || !clientSecret || !tokenUrl) {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && now < cachedAccessToken.expiresAtEpoch) {
    return cachedAccessToken.token;
  }

  if (inFlightAccessTokenRequest) {
    return inFlightAccessTokenRequest;
  }

  const tokenRequestPromise = (async (): Promise<string | null> => {
    const maxAttempts = Math.min(
      5,
      asPositiveInteger(process.env.DIRECTUS_TOKEN_REQUEST_MAX_ATTEMPTS, 3),
    );
    const retryBaseMs = asPositiveInteger(
      process.env.DIRECTUS_TOKEN_REQUEST_RETRY_BASE_MS,
      350,
    );
    const timeoutMs = Math.min(
      60000,
      asPositiveInteger(
        process.env.DIRECTUS_TOKEN_REQUEST_TIMEOUT_MS,
        DEFAULT_TOKEN_REQUEST_TIMEOUT_MS,
      ),
    );

    const audience = (process.env.DIRECTUS_AUTH_AUDIENCE ?? "").trim();
    const scope = (process.env.DIRECTUS_AUTH_SCOPE ?? "").trim();

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const body = new URLSearchParams({
        grant_type: "client_credentials",
        client_id: clientId,
        client_secret: clientSecret,
      });
      if (audience) {
        body.set("audience", audience);
      }
      if (scope) {
        body.set("scope", scope);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await fetch(tokenUrl, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
          },
          body,
          cache: "no-store",
          signal: controller.signal,
        });
      } catch {
        if (attempt < maxAttempts) {
          await wait(retryBaseMs * 2 ** (attempt - 1));
          continue;
        }
        return null;
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) {
        if (attempt < maxAttempts) {
          await wait(retryBaseMs * 2 ** (attempt - 1));
          continue;
        }
        return null;
      }

      const payload = (await response.json()) as TokenPayload;
      const accessToken = (payload.access_token ?? "").trim();
      if (!accessToken) {
        return null;
      }
      const expiresIn = Math.max(60, Number(payload.expires_in ?? 300));
      cachedAccessToken = {
        token: accessToken,
        expiresAtEpoch: now + expiresIn - TOKEN_EXPIRY_SAFETY_SECONDS,
      };
      return accessToken;
    }

    return null;
  })();

  inFlightAccessTokenRequest = tokenRequestPromise;
  try {
    return await tokenRequestPromise;
  } finally {
    if (inFlightAccessTokenRequest === tokenRequestPromise) {
      inFlightAccessTokenRequest = null;
    }
  }
}

async function buildUpstreamRequestHeaders(request: Request): Promise<Headers> {
  const headers = new Headers();
  headers.set("content-type", "application/json");
  headers.set("accept", "application/json");

  const clientId = (process.env.DIRECTUS_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.DIRECTUS_CLIENT_SECRET ?? "").trim();
  if (clientId && clientSecret) {
    headers.set("x-client-id", clientId);
    headers.set("x-client-secret", clientSecret);
  }

  const authorization = request.headers.get("authorization");
  if (authorization) {
    headers.set("authorization", authorization);
    return headers;
  }

  const serviceToken = await fetchServiceAccessToken();
  if (serviceToken) {
    headers.set("authorization", `Bearer ${serviceToken}`);
  }

  return headers;
}

async function executeFetchImageActionMutation(
  env: RuntimeEnv,
  endpoint: string,
  headers: Headers,
  input: Record<string, unknown>,
  actionName: string,
): Promise<ActionAttemptResult> {
  const payload = {
    query: buildGraphQLMutation(actionName),
    variables: {
      input,
    },
  };

  const init: RequestInit = {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    cache: "no-store",
  };

  const response = env.GRAPHQL
    ? await env.GRAPHQL.fetch(endpoint, init)
    : await fetch(endpoint, init);

  if (!response.ok) {
    return {
      ok: false,
      missingField: false,
      message: `GraphQL proxy request failed with HTTP ${response.status}.`,
    };
  }

  let graphQlPayload: GraphQLActionPayload<{
    fetchImage?: unknown;
  }>;
  try {
    graphQlPayload = (await response.json()) as GraphQLActionPayload<{
      fetchImage?: unknown;
    }>;
  } catch {
    return {
      ok: false,
      missingField: false,
      message: "GraphQL action returned a non-JSON response.",
    };
  }

  if (Array.isArray(graphQlPayload.errors) && graphQlPayload.errors.length > 0) {
    const messages = graphQlPayload.errors
      .map((entry) => (entry?.message ?? "").trim())
      .filter((entry) => entry.length > 0);
    const message = messages[0] ?? "GraphQL action returned an unknown error.";
    return {
      ok: false,
      missingField: isMissingMutationFieldError(message, actionName),
      message,
    };
  }

  const normalized = normalizeActionPayload(graphQlPayload.data?.fetchImage);
  if (!normalized) {
    return {
      ok: false,
      missingField: false,
      message: "GraphQL action response is missing expected payload.",
    };
  }

  return {
    ok: true,
    payload: normalized,
  };
}

async function discoverFetchActionName(
  env: RuntimeEnv,
  endpoint: string,
  headers: Headers,
): Promise<string | null> {
  if (discoveredFetchActionName) {
    return discoveredFetchActionName;
  }

  const now = Date.now();
  if (now - lastActionDiscoveryAttemptMs < ACTION_DISCOVERY_COOLDOWN_MS) {
    return null;
  }
  lastActionDiscoveryAttemptMs = now;

  const payload = {
    query: "query DiscoverMutationFields { __schema { mutationType { fields { name } } } }",
  };

  const init: RequestInit = {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    cache: "no-store",
  };

  const response = env.GRAPHQL
    ? await env.GRAPHQL.fetch(endpoint, init)
    : await fetch(endpoint, init);

  if (!response.ok) {
    return null;
  }

  let graphQlPayload: GraphQLMutationIntrospectionPayload;
  try {
    graphQlPayload = (await response.json()) as GraphQLMutationIntrospectionPayload;
  } catch {
    return null;
  }

  const fieldNames = (
    graphQlPayload.data?.__schema?.mutationType?.fields ?? []
  ).map((field) => (field?.name ?? "").trim());

  const ranked = fieldNames
    .filter((name) => name.length > 0 && IDENTIFIER_PATTERN.test(name))
    .map((name) => ({
      name,
      score: scoreDiscoveredActionName(name),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));

  if (ranked.length === 0) {
    return null;
  }

  discoveredFetchActionName = ranked[0].name;
  return discoveredFetchActionName;
}

async function fetchImageViaHttpFallback(
  env: RuntimeEnv,
  input: Record<string, unknown>,
  headers: Headers,
): Promise<FetchImageActionResult | null> {
  const fallbackUrls = resolveFetchActionHttpFallbackUrls();
  for (const fallbackUrl of fallbackUrls) {
    const init: RequestInit = {
      method: "POST",
      headers,
      body: JSON.stringify(input),
      cache: "no-store",
    };

    const response = env.GRAPHQL
      ? await env.GRAPHQL.fetch(fallbackUrl, init)
      : await fetch(fallbackUrl, init);

    if (!response.ok) {
      continue;
    }

    let payload: unknown;
    try {
      payload = (await response.json()) as unknown;
    } catch {
      continue;
    }

    const normalized = normalizeActionPayload(payload);
    if (!normalized) {
      continue;
    }

    return normalized;
  }

  return null;
}

function buildAssetProxyFallbackUrl(assetSegments: string[], request: Request): string {
  const base = normalizeProxyApiBaseUrl();
  const prefix = normalizeMediaProxyAssetPathPrefix();
  const encodedSegments = assetSegments.map((segment) => encodeURIComponent(segment));
  const suffix = encodedSegments.join("/");
  const requestUrl = new URL(request.url);

  const baseUrl = base.endsWith("/") ? base : `${base}/`;
  const target = new URL(baseUrl);
  target.pathname = `${prefix}/${suffix}`.replace(/\/{2,}/g, "/");
  target.search = requestUrl.search;
  return target.toString();
}

async function fetchFromDirectusAssetProxyFallback(
  env: RuntimeEnv,
  request: Request,
  assetSegments: string[],
  cacheControl: string,
): Promise<Response | null> {
  const targetUrl = buildAssetProxyFallbackUrl(assetSegments, request);
  const headers = new Headers();
  const accept = request.headers.get("accept");
  if (accept) {
    headers.set("accept", accept);
  }
  const range = request.headers.get("range");
  if (range) {
    headers.set("range", range);
  }

  const authorization = request.headers.get("authorization");
  if (authorization) {
    headers.set("authorization", authorization);
  } else {
    const serviceToken = await fetchServiceAccessToken();
    if (serviceToken) {
      headers.set("authorization", `Bearer ${serviceToken}`);
    }
  }

  const init: RequestInit = {
    method: request.method,
    headers,
    cache: "no-store",
  };

  const upstreamResponse = env.GRAPHQL
    ? await env.GRAPHQL.fetch(targetUrl, init)
    : await fetch(targetUrl, init);

  if (!upstreamResponse.ok) {
    return null;
  }

  const responseHeaders = new Headers(upstreamResponse.headers);
  if (!responseHeaders.has("Cache-Control")) {
    responseHeaders.set("Cache-Control", cacheControl);
  }
  responseHeaders.set("X-Cms-Media-Cache", "DIRECTUS-PROXY");
  responseHeaders.set("Accept-Ranges", "bytes");

  return new Response(request.method === "HEAD" ? null : upstreamResponse.body, {
    status: upstreamResponse.status,
    headers: responseHeaders,
  });
}

function parseSingleByteRange(rangeHeader: string | null, size: number): ByteRange | null {
  const value = (rangeHeader ?? "").trim();
  if (!value) {
    return null;
  }
  if (!value.toLowerCase().startsWith("bytes=")) {
    return null;
  }

  const raw = value.slice("bytes=".length).trim();
  if (!raw || raw.includes(",")) {
    return null;
  }

  const [startRaw, endRaw] = raw.split("-", 2).map((part) => part.trim());
  if (!startRaw && !endRaw) {
    return null;
  }

  if (!startRaw) {
    const suffixLength = Number.parseInt(endRaw, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return null;
    }
    const bounded = Math.min(suffixLength, size);
    return {
      start: Math.max(0, size - bounded),
      end: Math.max(0, size - 1),
    };
  }

  const start = Number.parseInt(startRaw, 10);
  if (!Number.isFinite(start) || start < 0 || start >= size) {
    return null;
  }

  if (!endRaw) {
    return { start, end: size - 1 };
  }

  const end = Number.parseInt(endRaw, 10);
  if (!Number.isFinite(end) || end < start) {
    return null;
  }
  return {
    start,
    end: Math.min(end, size - 1),
  };
}

function buildCanonicalQueryString(searchParams: URLSearchParams): string {
  const sorted = Array.from(searchParams.entries()).sort(([leftKey, leftValue], [rightKey, rightValue]) => {
    if (leftKey === rightKey) {
      return leftValue.localeCompare(rightValue);
    }
    return leftKey.localeCompare(rightKey);
  });

  if (sorted.length === 0) {
    return "";
  }

  const normalized = new URLSearchParams();
  sorted.forEach(([key, value]) => {
    normalized.append(key, value);
  });
  return `?${normalized.toString()}`;
}

function parseAssetSegments(params: RouteParams): string[] | null {
  const segments = Array.isArray(params.assetPath) ? params.assetPath : [];
  if (segments.length === 0) {
    return null;
  }

  const decoded = segments
    .map((segment) => {
      try {
        return decodeURIComponent(segment).trim();
      } catch {
        return segment.trim();
      }
    })
    .filter((segment) => segment.length > 0);

  if (decoded.length === 0) {
    return null;
  }

  if (!UUID_PATTERN.test(decoded[0])) {
    return null;
  }

  return decoded;
}

function buildR2Key(assetSegments: string[], request: Request): string {
  const pathname = assetSegments.join("/").toLowerCase();
  const query = buildCanonicalQueryString(new URL(request.url).searchParams);
  return `${pathname}${query}`;
}

function buildResponseHeadersFromR2(
  object: R2ObjectBody,
  defaultCacheControl: string,
): Headers {
  const headers = new Headers();
  if (object.httpMetadata?.contentType) {
    headers.set("Content-Type", object.httpMetadata.contentType);
  }
  if (object.httpMetadata?.contentDisposition) {
    headers.set("Content-Disposition", object.httpMetadata.contentDisposition);
  }
  if (object.httpMetadata?.contentEncoding) {
    headers.set("Content-Encoding", object.httpMetadata.contentEncoding);
  }
  if (object.httpMetadata?.contentLanguage) {
    headers.set("Content-Language", object.httpMetadata.contentLanguage);
  }
  if (object.httpMetadata?.cacheControl) {
    headers.set("Cache-Control", object.httpMetadata.cacheControl);
  } else {
    headers.set("Cache-Control", defaultCacheControl);
  }
  if (object.httpEtag) {
    headers.set("ETag", object.httpEtag);
  }
  if (Number.isFinite(object.size) && object.size >= 0) {
    headers.set("Content-Length", String(object.size));
  }
  headers.set("Accept-Ranges", "bytes");
  headers.set("X-Cms-Media-Cache", "R2-HIT");
  return headers;
}

function buildResponseHeadersFromAction(
  payload: FetchImageActionResult,
  cacheControl: string,
  contentLengthOverride?: number,
): Headers {
  const headers = new Headers();
  const contentType = (payload.content_type ?? "").trim();
  if (contentType) {
    headers.set("Content-Type", contentType);
  }
  const etag = (payload.etag ?? "").trim();
  if (etag) {
    headers.set("ETag", etag);
  }
  const lastModified = (payload.last_modified ?? "").trim();
  if (lastModified) {
    headers.set("Last-Modified", lastModified);
  }
  const contentLength =
    typeof contentLengthOverride === "number" && Number.isFinite(contentLengthOverride)
      ? contentLengthOverride
      : typeof payload.content_length === "number" && Number.isFinite(payload.content_length)
        ? payload.content_length
        : null;
  if (contentLength !== null && contentLength >= 0) {
    headers.set("Content-Length", String(contentLength));
  }

  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", cacheControl);
  headers.set("X-Cms-Media-Cache", "ACTION-MISS");
  return headers;
}

async function fetchImageFromHasuraAction(
  env: RuntimeEnv,
  request: Request,
  assetId: string,
): Promise<FetchImageActionResult> {
  const endpoint = normalizeGraphQLEndpoint();
  const requestUrl = new URL(request.url);
  const query = buildActionQueryObject(requestUrl.searchParams);

  const input: Record<string, unknown> = {
    asset_id: assetId,
    include_base64: request.method === "GET",
    include_data_url: false,
    timeout_seconds: readFetchTimeoutSeconds(),
    max_bytes: readFetchMaxBytes(),
  };
  if (Object.keys(query).length > 0) {
    input.query = query;
  }

  const headers = await buildUpstreamRequestHeaders(request);

  const actionCandidates = resolveFetchActionCandidates();
  let lastErrorMessage = "GraphQL action returned an unknown error.";
  let missingFieldErrorSeen = false;

  for (const actionName of actionCandidates) {
    const result = await executeFetchImageActionMutation(
      env,
      endpoint,
      headers,
      input,
      actionName,
    );
    if (result.ok) {
      discoveredFetchActionName = actionName;
      return result.payload;
    }

    lastErrorMessage = result.message;
    if (result.missingField) {
      missingFieldErrorSeen = true;
      continue;
    }
    if (isRetryableActionFailure(actionName, result.message)) {
      missingFieldErrorSeen = true;
      continue;
    }
    throw new Error(lastErrorMessage);
  }

  if (missingFieldErrorSeen) {
    const discoveredAction = await discoverFetchActionName(env, endpoint, headers);
    if (discoveredAction && !actionCandidates.includes(discoveredAction)) {
      const result = await executeFetchImageActionMutation(
        env,
        endpoint,
        headers,
        input,
        discoveredAction,
      );
      if (result.ok) {
        discoveredFetchActionName = discoveredAction;
        return result.payload;
      }
      lastErrorMessage = result.message;
      if (!result.missingField) {
        throw new Error(lastErrorMessage);
      }
    }

    const fallbackPayload = await fetchImageViaHttpFallback(env, input, headers);
    if (fallbackPayload) {
      return fallbackPayload;
    }
  }

  throw new Error(lastErrorMessage);
}

async function storeInR2(
  bucket: R2Bucket,
  key: string,
  body: ArrayBuffer | ArrayBufferView,
  payload: FetchImageActionResult,
  cacheControl: string,
): Promise<void> {
  const contentType = (payload.content_type ?? "").trim() || undefined;

  await bucket.put(key, body, {
    httpMetadata: {
      contentType,
      cacheControl,
    },
    customMetadata: {
      stored_at: new Date().toISOString(),
      source_url: payload.source_url ?? "",
      sha256: payload.sha256 ?? "",
      etag: payload.etag ?? "",
      last_modified: payload.last_modified ?? "",
    },
  });
}

async function handleAssetRequest(request: Request, params: RouteParams): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: {
        Allow: "GET, HEAD",
      },
    });
  }

  const assetSegments = parseAssetSegments(params);
  if (!assetSegments) {
    return new Response("Invalid asset id", { status: 400 });
  }
  const requestedRangeHeader = request.headers.get("range");

  const env = getRuntimeEnv();
  const cacheControl = normalizeCacheControl(null);
  const cacheKey = buildR2Key(assetSegments, request);
  const bucket = env.MEDIA;

  if (bucket) {
    const cached = await bucket.get(cacheKey);
    if (cached) {
      const headers = buildResponseHeadersFromR2(cached, cacheControl);
      const requestedRange = parseSingleByteRange(requestedRangeHeader, cached.size);
      if (requestedRangeHeader && !requestedRange) {
        headers.set("Content-Range", `bytes */${cached.size}`);
        headers.set("Cache-Control", "no-store");
        return new Response("Requested range is not satisfiable.", { status: 416, headers });
      }

      if (requestedRange) {
        const rangedLength = requestedRange.end - requestedRange.start + 1;
        const ranged = await bucket.get(cacheKey, {
          range: {
            offset: requestedRange.start,
            length: rangedLength,
          },
        });
        if (!ranged) {
          return new Response("Media not found", { status: 404 });
        }
        headers.set("Content-Range", `bytes ${requestedRange.start}-${requestedRange.end}/${cached.size}`);
        headers.set("Content-Length", String(rangedLength));
        if (request.method === "HEAD") {
          return new Response(null, { status: 206, headers });
        }
        return new Response(ranged.body, { status: 206, headers });
      }

      if (request.method === "HEAD") {
        return new Response(null, { status: 200, headers });
      }
      return new Response(cached.body, { status: 200, headers });
    }
  }

  const assetId = assetSegments[0].toLowerCase();
  let actionPayload: FetchImageActionResult;
  try {
    actionPayload = await fetchImageFromHasuraAction(env, request, assetId);
  } catch (error) {
    const directusProxyFallback = await fetchFromDirectusAssetProxyFallback(
      env,
      request,
      assetSegments,
      cacheControl,
    );
    if (directusProxyFallback) {
      return directusProxyFallback;
    }

    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : "Media action request failed.";
    return new Response(message, {
      status: 502,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  if (actionPayload.ok === false) {
    return new Response("Media action returned an unsuccessful payload.", {
      status: 502,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  }

  const effectiveCacheControl = normalizeCacheControl(actionPayload.cache_control ?? null);
  if (request.method === "HEAD") {
    const headers = buildResponseHeadersFromAction(actionPayload, effectiveCacheControl);
    return new Response(null, { status: 200, headers });
  }

  const base64 = (actionPayload.base64 ?? "").trim();
  if (!base64) {
    return new Response("Media action response is missing base64 payload.", {
      status: 502,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  }

  const bodyBuffer = decodeBase64(base64);
  if (bucket) {
    await storeInR2(bucket, cacheKey, bodyBuffer, actionPayload, effectiveCacheControl);
  }

  const headers = buildResponseHeadersFromAction(
    actionPayload,
    effectiveCacheControl,
    bodyBuffer.byteLength,
  );

  const requestedRange = parseSingleByteRange(requestedRangeHeader, bodyBuffer.byteLength);
  if (requestedRangeHeader && !requestedRange) {
    headers.set("Content-Range", `bytes */${bodyBuffer.byteLength}`);
    headers.set("Cache-Control", "no-store");
    return new Response("Requested range is not satisfiable.", { status: 416, headers });
  }

  if (requestedRange) {
    const rangedBody = bodyBuffer.slice(requestedRange.start, requestedRange.end + 1);
    headers.set(
      "Content-Range",
      `bytes ${requestedRange.start}-${requestedRange.end}/${bodyBuffer.byteLength}`,
    );
    headers.set("Content-Length", String(rangedBody.byteLength));
    return new Response(rangedBody, {
      status: 206,
      headers,
    });
  }

  return new Response(bodyBuffer, {
    status: 200,
    headers,
  });
}

export async function GET(request: Request, context: RouteContext) {
  const params = await context.params;
  return handleAssetRequest(request, params);
}

export async function HEAD(request: Request, context: RouteContext) {
  const params = await context.params;
  return handleAssetRequest(request, params);
}
