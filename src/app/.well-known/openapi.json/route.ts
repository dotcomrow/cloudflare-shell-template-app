import { servePublicApiDiscovery } from "@lib/cms/public-api-catalog";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return servePublicApiDiscovery(request, "openapi");
}
