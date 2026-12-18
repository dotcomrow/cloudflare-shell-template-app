import { fetchAppShellAndroidAssetLinks } from "@lib/cms/directus";
import { serveAndroidAssetLinks } from "@lib/cms/android-assetlinks";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return serveAndroidAssetLinks(request, fetchAppShellAndroidAssetLinks);
}
