import { getRequestContext } from "@cloudflare/next-on-pages";

type GraphQLError = {
  message: string;
};

type GraphQLPayload<TData> = {
  data?: TData;
  errors?: GraphQLError[];
};

type GraphQLServiceBinding = {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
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
  fetchedAt: string;
  error?: string;
};

const DEFAULT_COLLECTION = "app_shell";
const DEFAULT_FIELDS = [
  "id",
  "title",
  "subtitle",
  "body",
  "cta_label",
  "cta_url",
  "updated_at",
  "sort",
];
const DEFAULT_SLUG = "home";
const DEFAULT_SLUG_FIELD = "slug";
const DEFAULT_USE_SLUG_FILTER = true;

const identifierPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;

function sanitizeIdentifier(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }

  return identifierPattern.test(value) ? value : fallback;
}

function parseFields(csv: string | undefined): string[] {
  const rawFields = csv
    ?.split(",")
    .map((field) => field.trim())
    .filter((field) => field.length > 0) ?? [];

  const safeFields = rawFields.filter((field) => identifierPattern.test(field));
  return safeFields.length > 0 ? safeFields : DEFAULT_FIELDS;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getGraphQLServiceBinding(): GraphQLServiceBinding | undefined {
  try {
    const env = getRequestContext().env as { GRAPHQL?: GraphQLServiceBinding };
    return env.GRAPHQL;
  } catch {
    return undefined;
  }
}

function buildHeaders(): HeadersInit {
  const clientId = process.env.DIRECTUS_CLIENT_ID ?? "";
  const clientSecret = process.env.DIRECTUS_CLIENT_SECRET ?? "";

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };

  if (clientId && clientSecret) {
    headers["x-client-id"] = clientId;
    headers["x-client-secret"] = clientSecret;
  }

  return headers;
}

async function executeGraphQL<TData>(
  query: string,
  variables: Record<string, unknown>,
): Promise<TData> {
  const serviceBinding = getGraphQLServiceBinding();
  const endpoint = process.env.DIRECTUS_GRAPHQL_ENDPOINT ?? "http://localhost:8788/graphql";
  const target = serviceBinding ? "https://api/graphql" : endpoint;
  const graphQLFetch = serviceBinding ? serviceBinding.fetch.bind(serviceBinding) : fetch;

  const response = await graphQLFetch(target, {
    method: "POST",
    headers: buildHeaders(),
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`GraphQL request failed with HTTP ${response.status}.`);
  }

  const payload = (await response.json()) as GraphQLPayload<TData>;

  if (payload.errors?.length) {
    throw new Error(payload.errors.map((entry) => entry.message).join("; "));
  }

  if (!payload.data) {
    throw new Error("GraphQL response did not include data.");
  }

  return payload.data;
}

function buildCollectionQuery(
  collection: string,
  fields: string[],
  slugField: string,
  useSlugFilter: boolean,
): string {
  const variableDefinition = useSlugFilter ? "($slug: String!)" : "";
  const filterClause = useSlugFilter
    ? `(filter: { ${slugField}: { _eq: $slug } }, limit: 20, sort: ["sort"])`
    : `(limit: 20, sort: ["sort"])`;

  return `
    query AppShellContent${variableDefinition} {
      ${collection}${filterClause} {
        ${fields.join("\n")}
      }
    }
  `;
}

function parseCollectionRows(
  payload: Record<string, unknown>,
  collection: string,
): AppShellSection[] {
  const rows = payload[collection];
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows.filter(isRecord) as AppShellSection[];
}

export async function fetchAppShellContent(): Promise<AppShellContent> {
  const collection = sanitizeIdentifier(
    process.env.DIRECTUS_CONTENT_COLLECTION,
    DEFAULT_COLLECTION,
  );
  const slugField = sanitizeIdentifier(
    process.env.DIRECTUS_CONTENT_SLUG_FIELD,
    DEFAULT_SLUG_FIELD,
  );
  const slug = process.env.DIRECTUS_CONTENT_SLUG ?? DEFAULT_SLUG;
  const useSlugFilter =
    (process.env.DIRECTUS_CONTENT_USE_SLUG_FILTER ?? String(DEFAULT_USE_SLUG_FILTER)) !== "false";
  const fields = parseFields(process.env.DIRECTUS_CONTENT_FIELDS);
  const query = buildCollectionQuery(collection, fields, slugField, useSlugFilter);

  try {
    const variables = useSlugFilter ? { slug } : {};
    const data = await executeGraphQL<Record<string, unknown>>(query, variables);
    const rows = parseCollectionRows(data, collection);

    return {
      collection,
      hero: rows[0] ?? null,
      sections: rows.slice(1),
      fetchedAt: new Date().toISOString(),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown GraphQL error";

    return {
      collection,
      hero: null,
      sections: [],
      fetchedAt: new Date().toISOString(),
      error: message,
    };
  }
}
