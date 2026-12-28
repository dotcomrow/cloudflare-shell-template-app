import {
  parsePublicCmsUpdatesQuery,
  PublicCmsUpdatesRequestError,
  publicCmsUpdatesOpenApi,
  requestPublicCmsUpdates,
} from "./public-cms-updates";
import type { PublicCmsGraphQLExecutor } from "./public-cms-updates";

export type PublicCmsDiscoveryEntry = {
  function: string;
  pagePath: string;
  siteKey: string;
  displayName: string;
  description: string;
  representativeQueries: readonly string[];
};

type PublicCmsFunctionDefinition = {
  discovery: Omit<PublicCmsDiscoveryEntry, "function">;
  openApi: {
    operationId: string;
    parameters?: readonly {
      name: string;
      in: "query";
      schema: { type: "string" | "integer" | "array"; maxItems?: number; items?: { type: "string"; maxLength: number } };
    }[];
    responses: Record<string, unknown>;
  };
  parse: (searchParams: URLSearchParams) => Record<string, unknown>;
  execute: (
    input: Record<string, unknown>,
    graphql?: PublicCmsGraphQLExecutor,
  ) => Promise<Record<string, unknown>>;
  isClientError: (error: unknown) => error is Error & { code: string };
};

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
    execute: requestPublicCmsUpdates,
    isClientError: (error): error is PublicCmsUpdatesRequestError =>
      error instanceof PublicCmsUpdatesRequestError,
  },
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
    const input = definition.parse(new URL(request.url).searchParams);
    return jsonResponse(await definition.execute(input, graphql));
  } catch (error) {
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
