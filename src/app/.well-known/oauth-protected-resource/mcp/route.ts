import { serveMcpResourceMetadata } from "@lib/cms/graphql-mcp-auth";

export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  return serveMcpResourceMetadata(request);
}
