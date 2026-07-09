import { fetchAppShellContent } from "@lib/cms/directus";
import { respondWithCmsIcon } from "@lib/cms/icon-response";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const content = await fetchAppShellContent();
  return respondWithCmsIcon(request, content, "shortcut");
}
