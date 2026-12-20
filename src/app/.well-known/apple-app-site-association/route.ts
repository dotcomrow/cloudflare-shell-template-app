import { fetchAppShellAppleAssociation } from "@lib/cms/directus";
import { serveAppleAssociation } from "@lib/cms/apple-association";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return serveAppleAssociation(request, fetchAppShellAppleAssociation);
}
