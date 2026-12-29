import {
  parsePublicCmsUpdatesQuery,
  PublicCmsUpdatesRequestError,
  publicCmsUpdatesOpenApi,
  requestPublicCmsUpdates,
} from "./public-cms-updates";
import type { PublicCmsGraphQLExecutor } from "./public-cms-updates";
import { readPublicPageRuntimeData } from "./directus";
import { readPublishedPageContent } from "./public-page-markdown";

export type PublicCmsDiscoveryEntry = {
  function: string;
  pagePath: string;
  siteKey: string;
  displayName: string;
  description: string;
  representativeQueries: readonly string[];
  runtimeService?: string;
};

type PublicCmsFunctionDefinition = {
  discovery: Omit<PublicCmsDiscoveryEntry, "function">;
  openApi: {
    operationId: string;
    parameters?: readonly {
      name: string;
      in: "query";
      schema: {
        type: "string" | "integer" | "array";
        maxItems?: number;
        maxLength?: number;
        minimum?: number;
        maximum?: number;
        items?: { type: "string"; maxLength: number };
      };
    }[];
    responses: Record<string, unknown>;
  };
  parse: (searchParams: URLSearchParams) => Record<string, unknown>;
  execute: (
    input: Record<string, unknown>,
    origin: URL,
    graphql?: PublicCmsGraphQLExecutor,
  ) => Promise<Record<string, unknown>>;
  isClientError: (error: unknown) => error is Error & { code: string };
};

class InvalidPublicRuntimeQuery extends Error {
  readonly code = "invalid_query";
}

const changelogParameters = [
  { name: "q", in: "query", schema: { type: "string", maxLength: 200 } },
  { name: "type", in: "query", schema: { type: "string", maxLength: 24 } },
  { name: "product", in: "query", schema: { type: "string", maxLength: 80 } },
  { name: "page", in: "query", schema: { type: "integer", minimum: 1, maximum: 100_000 } },
] as const;

function publicRuntimeFunction(
  service: string,
  discovery: Omit<PublicCmsDiscoveryEntry, "function" | "siteKey">,
  parameters: PublicCmsFunctionDefinition["openApi"]["parameters"] = [],
): PublicCmsFunctionDefinition {
  return {
    discovery: { ...discovery, siteKey: "external", runtimeService: service },
    openApi: {
      operationId: service,
      parameters,
      responses: {
        "200": {
          description: discovery.description,
          content: { "application/json": { schema: { type: "object" } } },
        },
        "400": { description: "Invalid query parameters." },
        "404": { description: "No public data is published for this app." },
        "502": { description: "The public data source is unavailable." },
      },
    },
    parse(searchParams) {
      const query: Record<string, unknown> = {};
      for (const [name, value] of searchParams) {
        const schema = parameters.find(parameter => parameter.name === name)?.schema;
        if (!schema || Object.hasOwn(query, name) || /[\u0000-\u001f\u007f]/.test(value)) {
          throw new InvalidPublicRuntimeQuery();
        }
        if (schema.type === "integer") {
          const number = Number(value);
          if (!/^\d+$/.test(value) || !Number.isSafeInteger(number)
            || number < (schema.minimum ?? 0) || number > (schema.maximum ?? 100_000)) {
            throw new InvalidPublicRuntimeQuery();
          }
        } else if (value.length > (schema.maxLength ?? 200)) {
          throw new InvalidPublicRuntimeQuery();
        }
        // Page templates read the same string-valued query parameters as an HTML request.
        query[name] = value;
      }
      return query;
    },
    async execute(input, origin) {
      const url = new URL(discovery.pagePath, origin);
      const content = await readPublishedPageContent(url, null);
      if (!content || content.siteKey !== "external") throw new PublicRuntimeNotPublished();
      const result = await readPublicPageRuntimeData(content, service, url.pathname, input);
      if (!result || typeof result !== "object" || Array.isArray(result)) throw new PublicRuntimeNotPublished();
      if ((result as Record<string, unknown>).ok === false) throw new Error("runtime_source_unavailable");
      return result as Record<string, unknown>;
    },
    isClientError: (error): error is InvalidPublicRuntimeQuery => error instanceof InvalidPublicRuntimeQuery,
  };
}

class PublicRuntimeNotPublished extends Error {}

// This registry is the security boundary. Adding a public function requires a
// code-reviewed fixed GraphQL action, strict input parser, and response parser.
// The request never supplies an action name, URL, headers, or credentials.
const PUBLIC_CMS_FUNCTIONS: Readonly<Record<string, PublicCmsFunctionDefinition>> = {
  cms_updates: {
    discovery: {
      pagePath: "/updates",
      siteKey: "external",
      displayName: "Website updates",
      description: "Read published product and company updates. Search by keyword or filter by category and tag.",
      representativeQueries: [
        "What has this site published recently?",
        "What are the latest product announcements?",
      ],
    },
    openApi: publicCmsUpdatesOpenApi,
    parse: parsePublicCmsUpdatesQuery,
    execute: (input, _origin, graphql) => requestPublicCmsUpdates(input, graphql),
    isClientError: (error): error is PublicCmsUpdatesRequestError =>
      error instanceof PublicCmsUpdatesRequestError,
  },
  public_status: publicRuntimeFunction("public_status", {
    pagePath: "/status",
    displayName: "Service status",
    description: "Read the current published status and checks for this website's services.",
    representativeQueries: ["Are the services operational?", "When was the status last checked?"],
  }),
  cms_changelog: publicRuntimeFunction("cms_changelog", {
    pagePath: "/changelog",
    displayName: "Website changelog",
    description: "Read published changes and their release dates.",
    representativeQueries: ["What has changed recently?", "When was this update released?"],
  }, changelogParameters),
  cms_products: publicRuntimeFunction("cms_products", {
    pagePath: "/roadmap",
    displayName: "Public roadmap",
    description: "Read the published list of products and planned work.",
    representativeQueries: ["What is currently being built?", "What is on the public roadmap?"],
  }),
};

function jsonResponse(payload: unknown, status = 200): Response {
  return Response.json(payload, {
    status,
    headers: {
      "cache-control": "no-store, no-cache, must-revalidate",
      "content-type": "application/json",
      "x-content-type-options": "nosniff",
    },
  });
}

export async function handlePublicCmsFunctionRequest(
  request: Request,
  functionName: string,
  graphql?: PublicCmsGraphQLExecutor,
): Promise<Response> {
  if (request.method !== "GET") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  const definition = Object.hasOwn(PUBLIC_CMS_FUNCTIONS, functionName)
    ? PUBLIC_CMS_FUNCTIONS[functionName] : undefined;
  if (!definition) {
    return jsonResponse({ ok: false, error: "function_not_found" }, 404);
  }

  try {
    const url = new URL(request.url);
    const input = definition.parse(url.searchParams);
    return jsonResponse(await definition.execute(input, url, graphql));
  } catch (error) {
    if (error instanceof PublicRuntimeNotPublished) return jsonResponse({ ok: false, error: "function_not_found" }, 404);
    if (definition.isClientError(error)) {
      return jsonResponse({ ok: false, error: error.code }, 400);
    }
    console.error("[public-cms-function] request_failed", {
      functionName,
      code: "service_request_failed",
    });
    return jsonResponse({ ok: false, error: "service_unavailable" }, 502);
  }
}

export function listPublicCmsFunctions(): string[] {
  return Object.keys(PUBLIC_CMS_FUNCTIONS);
}

export function listPublicCmsDiscoveryEntries(): PublicCmsDiscoveryEntry[] {
  return Object.entries(PUBLIC_CMS_FUNCTIONS).map(([name, definition]) => ({
    ...definition.discovery,
    function: name,
  }));
}

export function getPublicCmsOpenApiOperation(functionName: string) {
  return Object.hasOwn(PUBLIC_CMS_FUNCTIONS, functionName) ? PUBLIC_CMS_FUNCTIONS[functionName].openApi : undefined;
}
