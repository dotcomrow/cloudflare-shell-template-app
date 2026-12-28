import type { PublicAppDiscoveryReader } from "./public-api-catalog";
import { getPublicCmsOpenApiOperation, handlePublicCmsFunctionRequest } from "./public-cms-functions";
import { readPublicPageMarkdown } from "./public-page-markdown";

type Discovery = NonNullable<Awaited<ReturnType<PublicAppDiscoveryReader>>>;
type ToolArguments = Record<string, unknown>;
export type McpTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, unknown>;
    required?: string[];
    additionalProperties: false;
  };
  readOnly?: boolean;
  execute: (args: ToolArguments) => Promise<Record<string, unknown>>;
};

export class InvalidPublicToolArguments extends Error {}

const MAX_PAGES_PER_CALL = 100;
const MAX_MARKDOWN_LENGTH = 64_000;

function publicQueryParameters(args: ToolArguments, operation: NonNullable<ReturnType<typeof getPublicCmsOpenApiOperation>>) {
  const parameters = new Map(operation.parameters?.map(parameter => [parameter.name, parameter.schema]));
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    const schema = parameters.get(key);
    if (schema?.type === "array" && Array.isArray(value)
      && value.length <= (schema.maxItems ?? 20)
      && value.every(item => typeof item === "string" && item.trim().length > 0
        && item.length <= (schema.items?.maxLength ?? 200))) {
      for (const item of value) query.append(key, item);
    } else if ((schema?.type === "integer" && typeof value === "number" && Number.isSafeInteger(value))
      || (schema?.type === "string" && typeof value === "string")) {
      query.set(key, String(value));
    } else {
      throw new InvalidPublicToolArguments();
    }
  }
  return query;
}

export function publicMcpTools(
  discovery: Discovery,
  url: URL,
  readMarkdown = readPublicPageMarkdown,
  callPublicApi = handlePublicCmsFunctionRequest,
): McpTool[] {
  const tools: McpTool[] = [];
  const pages = discovery.catalog.entries.filter(entry => entry.type === "text/html");
  if (pages.length) {
    const pageByPath = new Map(pages.map(page => [new URL(page.url).pathname, page]));
    tools.push({
      name: "list_public_pages",
      title: "List public pages",
      description: "Find published pages for this app, including their titles, descriptions and URLs.",
      inputSchema: {
        type: "object",
        properties: { offset: { type: "integer", minimum: 0, default: 0 } },
        additionalProperties: false,
      },
      async execute(args) {
        const offset = args.offset === undefined ? 0 : args.offset;
        if (Object.keys(args).some(key => key !== "offset") || typeof offset !== "number"
          || !Number.isSafeInteger(offset) || offset < 0) throw new InvalidPublicToolArguments();
        const end = offset + MAX_PAGES_PER_CALL;
        return {
          pages: pages.slice(offset, end).map(({ displayName, description, url }) => ({
            title: displayName, description, url,
          })),
          nextOffset: end < pages.length ? end : null,
        };
      },
    }, {
      name: "read_public_page",
      title: "Read a public page",
      description: "Read the published text of a page returned by list_public_pages as Markdown.",
      inputSchema: {
        type: "object",
        properties: { path: { type: "string", description: "An exact page pathname, for example /about.", maxLength: 512 } },
        required: ["path"],
        additionalProperties: false,
      },
      async execute(args) {
        if (Object.keys(args).length !== 1 || typeof args.path !== "string" || args.path.length > 512) {
          throw new InvalidPublicToolArguments();
        }
        const page = pageByPath.get(args.path);
        if (!page) throw new InvalidPublicToolArguments();
        const markdown = await readMarkdown(new URL(page.url), null);
        if (!markdown) throw new Error("public_page_unavailable");
        return { url: page.url, markdown: markdown.slice(0, MAX_MARKDOWN_LENGTH), truncated: markdown.length > MAX_MARKDOWN_LENGTH };
      },
    });
  }

  for (const entry of discovery.functions) {
    const operation = getPublicCmsOpenApiOperation(entry.function);
    if (!operation) continue;
    tools.push({
      name: entry.function,
      title: entry.displayName,
      description: entry.description,
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(operation.parameters?.map(parameter => [parameter.name, parameter.schema]) ?? []),
        additionalProperties: false,
      },
      async execute(args) {
        const target = new URL(`/api/cms/functions/${entry.function}`, url.origin);
        target.search = publicQueryParameters(args, operation).toString();
        const response = await callPublicApi(new Request(target), entry.function);
        if (response.status === 400) throw new InvalidPublicToolArguments();
        if (!response.ok) throw new Error("public_api_unavailable");
        return await response.json() as Record<string, unknown>;
      },
    });
  }

  return tools.sort((left, right) => left.name.localeCompare(right.name));
}
