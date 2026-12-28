import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Validator, type Schema } from "@cfworker/json-schema";
import type { ServiceBindingFetcher } from "./directus/types";
import { InvalidPublicToolArguments, type McpTool } from "./public-mcp-tools";

const MARKER = "\nsuncoast-mcp-v1:";
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const PARAMETER_GROUPS = new Set(["path", "query", "headers", "body"]);
const ALLOWED_HEADERS = new Set(["x-workspace-id", "if-match", "idempotency-key"]);
const DISCOVERY_QUERY = `query McpToolCatalog {
  __type(name: "mutation_root") { fields { name description } }
}`;

type GraphqlField = { name: string; description: string | null };
type GraphqlExecutor = (document: string, variables?: Record<string, unknown>) => Promise<Record<string, unknown>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readToolDescriptor(field: GraphqlField, app: string) {
  const offset = field.description?.indexOf(MARKER) ?? -1;
  if (!/^gravitee_[a-z0-9_]{1,119}$/.test(field.name) || offset < 0 || !field.description) return null;
  const metadata = field.description.slice(offset + MARKER.length);
  if (metadata.length > 20_000) return null;
  const value: unknown = JSON.parse(metadata);
  if (!isRecord(value) || !Array.isArray(value.apps) || !value.apps.includes(app)
      || typeof value.title !== "string" || typeof value.description !== "string"
      || typeof value.method !== "string" || !METHODS.has(value.method)) return null;
  const schema = value.inputSchema;
  if (!isRecord(schema) || schema.type !== "object" || schema.additionalProperties !== false
      || !isRecord(schema.properties)
      || Object.keys(schema.properties).some(key => !PARAMETER_GROUPS.has(key))) return null;
  const jsonQueryParameters = Array.isArray(value.jsonQueryParameters) ? value.jsonQueryParameters : [];
  if (jsonQueryParameters.some(name => typeof name !== "string")) return null;
  return {
    title: value.title, description: value.description, method: value.method,
    schema: schema as McpTool["inputSchema"], jsonQueryParameters: new Set(jsonQueryParameters),
  };
}

export function graphqlToolsFromFields(fields: GraphqlField[], app: string, execute: GraphqlExecutor): McpTool[] {
  return fields.flatMap(field => {
    try {
      const descriptor = readToolDescriptor(field, app);
      if (!descriptor) return [];
      const validator = new Validator(descriptor.schema as Schema, "2020-12", true);
      return [{
        name: field.name,
        title: descriptor.title,
        description: descriptor.description,
        inputSchema: descriptor.schema,
        readOnly: descriptor.method === "GET" || descriptor.method === "HEAD",
        async execute(args) {
          if (!validator.validate(args).valid) throw new InvalidPublicToolArguments();
          if (isRecord(args.headers) && Object.entries(args.headers).some(([name, value]) =>
            !ALLOWED_HEADERS.has(name.toLowerCase()) || typeof value !== "string" || /[\r\n\0]/.test(value),
          )) throw new InvalidPublicToolArguments();
          const input = { ...args };
          if (descriptor.jsonQueryParameters.size && isRecord(args.query)) {
            input.query = Object.fromEntries(Object.entries(args.query).map(([key, value]) => [
              key, descriptor.jsonQueryParameters.has(key) ? JSON.stringify(value) : value,
            ]));
          }
          const data = await execute(
            `mutation McpToolCall($input: json!) { ${field.name}(input: $input) }`, { input },
          );
          if (!Object.hasOwn(data, field.name)) throw new Error("GraphQL tool returned no result");
          const output = data[field.name];
          return isRecord(output) ? output : { result: output };
        },
      } satisfies McpTool];
    } catch {
      return [];
    }
  }).sort((left, right) => left.name.localeCompare(right.name));
}

export async function discoverGraphqlMcpTools(app: string, accessToken: string): Promise<McpTool[]> {
  const { GRAPHQL } = getCloudflareContext().env as { GRAPHQL?: ServiceBindingFetcher };
  if (!GRAPHQL) throw new Error("GraphQL service is unavailable");
  const execute: GraphqlExecutor = async (query, variables) => {
    const response = await GRAPHQL.fetch("https://graphql.internal/graphql", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) throw new Error("GraphQL request failed");
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !isRecord(payload.data) || payload.errors) throw new Error("GraphQL operation failed");
    return payload.data;
  };
  const data = await execute(DISCOVERY_QUERY);
  if (!isRecord(data.__type) || !Array.isArray(data.__type.fields)) return [];
  const fields = data.__type.fields.flatMap(field => {
    if (!isRecord(field) || typeof field.name !== "string" || typeof field.description !== "string") return [];
    return [{ name: field.name, description: field.description }];
  });
  return graphqlToolsFromFields(fields, app, execute);
}
