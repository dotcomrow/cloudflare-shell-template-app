import { fetchAppShellArdConfiguration, fetchAppShellSitemapEntries } from "@lib/cms/directus";
import { servePublicArdCatalog } from "@lib/cms/public-ard-catalog";
import { listPublicCmsFunctions } from "@lib/cms/public-cms-functions";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return servePublicArdCatalog(
    request,
    fetchAppShellArdConfiguration,
    listPublicCmsFunctions(),
    () => fetchAppShellSitemapEntries({ includePageMetadata: true }),
  );
}
