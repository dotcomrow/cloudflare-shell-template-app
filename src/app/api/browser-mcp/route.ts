import { serveBrowserMcp } from "@lib/cms/public-mcp";

export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return serveBrowserMcp(request);
}
