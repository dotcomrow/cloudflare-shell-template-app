import { readPublicAppDiscovery } from "@lib/cms/public-api-catalog";
import { readMcpResource } from "@lib/cms/graphql-mcp-auth";
import { buildMcpServerCard, MCP_SERVER_CARD_MEDIA_TYPE } from "@lib/cms/mcp-server-card";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
  try {
    if (!readMcpResource(request) && !(await readPublicAppDiscovery(url, true))?.homepage) {
      return new Response(null, { status: 404, headers });
    }
    return Response.json(buildMcpServerCard(url), {
      headers: {
        ...headers,
        "cache-control": "public, max-age=300",
        "access-control-allow-origin": "*",
        "content-type": MCP_SERVER_CARD_MEDIA_TYPE,
      },
    });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
