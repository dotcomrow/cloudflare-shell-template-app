import { decodeModuleProps, type CmsModuleProps } from "./modules/contract";
import { renderCmsHandlebarsTemplate } from "./directus";

export const SERVER_RENDERED_SECTION_MODULE_KEY = "server-rendered-section";

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_RESPONSE_BYTES = 1_048_576;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 30_000;

type ServerRenderedSectionProps = {
  source: string;
  url: string;
  method: "GET" | "POST";
  headers?: Record<string, string>;
  query?: Record<string, unknown>;
  body?: unknown;
  bodyMode: "raw" | "envelope";
  timeoutMs: number;
  maxResponseBytes: number;
  responseFormat: "html" | "json";
  htmlPath?: string;
  templateProcessing: "none" | "handlebars";
  templateDataPath?: string;
  templateData: Record<string, unknown>;
  fallbackHtml?: string;
  onError?: "fallback" | "fail-page";
};

export type ServerRenderedSectionContext = {
  slug: string;
  languageCode?: string;
  path?: string;
  url?: string;
  query?: Record<string, string | string[]>;
  params?: Record<string, string>;
  authorization?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function readContextPath(value: unknown, path: string): unknown {
  let current = value;
  for (const segment of path.split(".").filter(Boolean)) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

function requestTemplateRoot(context: ServerRenderedSectionContext): Record<string, unknown> {
  const page = {
    slug: context.slug,
    languageCode: context.languageCode,
    path: context.path,
    url: context.url,
    query: context.query ?? {},
    params: context.params ?? {},
  };
  return { page, request: page };
}

export function resolveServerRenderedSectionRequestValue(
  value: unknown,
  context: ServerRenderedSectionContext,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => resolveServerRenderedSectionRequestValue(item, context));
  }
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [
      key,
      resolveServerRenderedSectionRequestValue(child, context),
    ]));
  }
  if (typeof value !== "string") {
    return value;
  }
  const root = requestTemplateRoot(context);
  const exact = value.match(
    /^\s*\{\{\s*@root\.(page|request)\.([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}\s*$/,
  );
  if (exact) {
    return readContextPath(root, `${exact[1]}.${exact[2]}`);
  }
  return value.replace(
    /\{\{\s*@root\.(page|request)\.([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/g,
    (_match, scope: string, path: string) => {
      const resolved = readContextPath(root, `${scope}.${path}`);
      return typeof resolved === "string" || typeof resolved === "number" || typeof resolved === "boolean"
        ? String(resolved)
        : "";
    },
  );
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function decodeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

function parsePositiveInteger(value: unknown, fallback: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    return fallback;
  }
  return Math.min(value, maximum);
}

function parseSectionProps(props: CmsModuleProps): ServerRenderedSectionProps {
  const source = asNonEmptyString(props.source);
  if (!source) {
    throw new Error("Server-rendered section requires a source.");
  }
  const sourceConfig = isRecord(props.__serverRenderSource)
    ? props.__serverRenderSource
    : {};
  const url = asNonEmptyString(sourceConfig.url);
  if (!url) {
    throw new Error(`Server-rendered source '${source}' is not configured.`);
  }
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "https:") {
    throw new Error("Server-rendered section URL must use HTTPS.");
  }
  if (parsedUrl.username || parsedUrl.password) {
    throw new Error("Server-rendered section URL cannot contain credentials.");
  }
  return {
    source,
    url: parsedUrl.toString(),
    method: sourceConfig.method === "POST" ? "POST" : "GET",
    headers: isRecord(sourceConfig.headers)
      ? Object.fromEntries(
          Object.entries(sourceConfig.headers).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : undefined,
    query: isRecord(props.query) ? props.query : undefined,
    body: props.body,
    bodyMode: sourceConfig.bodyMode === "envelope" ? "envelope" : "raw",
    timeoutMs: parsePositiveInteger(sourceConfig.timeoutMs, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS),
    maxResponseBytes: parsePositiveInteger(
      sourceConfig.maxResponseBytes,
      DEFAULT_MAX_RESPONSE_BYTES,
      DEFAULT_MAX_RESPONSE_BYTES,
    ),
    responseFormat: sourceConfig.responseFormat === "json" ? "json" : "html",
    htmlPath: asNonEmptyString(sourceConfig.htmlPath),
    templateProcessing: sourceConfig.templateProcessing === "none" ? "none" : "handlebars",
    templateDataPath: asNonEmptyString(sourceConfig.templateDataPath),
    templateData: isRecord(props.templateData) ? props.templateData : {},
    fallbackHtml: typeof props.fallbackHtml === "string" ? props.fallbackHtml : undefined,
    onError: props.onError === "fail-page" ? "fail-page" : "fallback",
  };
}

function addQuery(url: URL, query: Record<string, unknown> | undefined): void {
  if (!query) {
    return;
  }
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      url.searchParams.set(key, String(value));
    }
  }
}

function readJsonPath(value: unknown, path: string | undefined): unknown {
  const segments = (path ?? "html").split(".").map((segment) => segment.trim()).filter(Boolean);
  let current = value;
  for (const segment of segments) {
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

async function readLimitedResponse(response: Response, maximumBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new Error(`Server-render response exceeds ${maximumBytes} bytes.`);
  }
  const body = await response.text();
  if (new TextEncoder().encode(body).byteLength > maximumBytes) {
    throw new Error(`Server-render response exceeds ${maximumBytes} bytes.`);
  }
  return body;
}

async function fetchSectionHtml(
  props: ServerRenderedSectionProps,
  context: ServerRenderedSectionContext,
): Promise<string> {
  const url = new URL(props.url);
  const resolvedQuery = resolveServerRenderedSectionRequestValue(props.query, context);
  addQuery(url, isRecord(resolvedQuery) ? resolvedQuery : undefined);
  const headers = new Headers(props.headers);
  headers.delete("authorization");
  if (context.authorization) {
    headers.set("authorization", context.authorization);
  }
  headers.set("accept", props.responseFormat === "json" ? "application/json" : "text/html");
  headers.set("x-suncoast-page-slug", context.slug);
  if (context.languageCode) {
    headers.set("x-suncoast-language-code", context.languageCode);
  }

  const request: RequestInit = {
    method: props.method,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(Math.max(MIN_TIMEOUT_MS, props.timeoutMs)),
  };
  if (props.method === "POST") {
    headers.set("content-type", "application/json");
    request.body = JSON.stringify(
      props.bodyMode === "envelope"
        ? {
            input: resolveServerRenderedSectionRequestValue(props.body ?? {}, context),
            context: {
              slug: context.slug,
              languageCode: context.languageCode,
              path: context.path,
              url: context.url,
              query: context.query ?? {},
              params: context.params ?? {},
            },
          }
        : resolveServerRenderedSectionRequestValue(props.body ?? {}, context),
    );
  }

  const response = await fetch(url, request);
  if (!response.ok) {
    throw new Error(`Server-render backend returned HTTP ${response.status}.`);
  }
  const responseBody = await readLimitedResponse(
    response,
    props.maxResponseBytes,
  );
  let responseValue: unknown = responseBody;
  let html = responseBody;
  if (props.responseFormat === "json") {
    const parsed = JSON.parse(responseBody) as unknown;
    responseValue = parsed;
    const extractedHtml = readJsonPath(parsed, props.htmlPath);
    if (typeof extractedHtml !== "string") {
      throw new Error(`Server-render JSON response did not contain '${props.htmlPath ?? "html"}'.`);
    }
    html = extractedHtml;
  }

  if (props.templateProcessing === "none") {
    return html;
  }
  const selectedTemplateData = props.responseFormat === "json"
    ? readJsonPath(responseValue, props.templateDataPath ?? "data") ?? responseValue
    : undefined;
  const responseData = isRecord(selectedTemplateData)
    ? selectedTemplateData
    : { value: selectedTemplateData };
  return renderCmsHandlebarsTemplate(
    html,
    responseData,
    props.templateData,
    {
      page: {
        slug: context.slug,
        languageCode: context.languageCode,
        path: context.path,
        url: context.url,
        query: context.query ?? {},
        params: context.params ?? {},
      },
      response: responseValue,
    },
  );
}

function renderFallback(source: string, fallbackHtml: string | undefined): string {
  return `<section class="cms-server-rendered-section cms-server-rendered-section--fallback" data-server-render-source="${escapeHtml(source)}">${fallbackHtml ?? ""}</section>`;
}

async function renderPlaceholder(
  encodedProps: string,
  context: ServerRenderedSectionContext,
): Promise<string> {
  let props: ServerRenderedSectionProps | undefined;
  try {
    props = parseSectionProps(decodeModuleProps(decodeHtmlAttribute(encodedProps)));
    const html = await fetchSectionHtml(props, context);
    return `<section class="cms-server-rendered-section" data-server-render-source="${escapeHtml(props.source)}">${html}</section>`;
  } catch (error) {
    if (props?.onError === "fail-page") {
      throw error;
    }
    console.error("Server-rendered CMS section failed.", {
      source: props?.source ?? "unknown",
      message: error instanceof Error ? error.message : String(error),
    });
    return renderFallback(props?.source ?? "unknown", props?.fallbackHtml);
  }
}

export async function renderServerRenderedSections(
  html: string,
  context: ServerRenderedSectionContext,
): Promise<string> {
  if (!html.includes(`data-cms-module-key="${SERVER_RENDERED_SECTION_MODULE_KEY}"`)) {
    return html;
  }

  const placeholderPattern = new RegExp(
    `<div\\b(?=[^>]*\\bdata-cms-module-key="${SERVER_RENDERED_SECTION_MODULE_KEY}")(?=[^>]*\\bdata-cms-module-props="([^"]*)")[^>]*>\\s*</div>`,
    "g",
  );
  const matches = [...html.matchAll(placeholderPattern)];
  if (matches.length === 0) {
    return html;
  }

  const replacements = await Promise.all(
    matches.map((match) => renderPlaceholder(match[1] ?? "", context)),
  );
  let rendered = "";
  let cursor = 0;
  matches.forEach((match, index) => {
    const matchIndex = match.index ?? cursor;
    rendered += html.slice(cursor, matchIndex) + replacements[index];
    cursor = matchIndex + match[0].length;
  });
  return rendered + html.slice(cursor);
}
