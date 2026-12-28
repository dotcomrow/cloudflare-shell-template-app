import { rejectMcpMethod, servePublicMcp } from "@lib/cms/public-mcp";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return servePublicMcp(request);
}

export const GET = rejectMcpMethod;
export const DELETE = rejectMcpMethod;
export const OPTIONS = rejectMcpMethod;
