import { fetchAppShellContent, normalizeCmsContentSlug } from "@lib/cms/directus";
import { respondWithCmsIcon } from "@lib/cms/icon-response";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const kind = request.nextUrl.searchParams.get("kind") ?? "icon";
  const slug = normalizeCmsContentSlug(request.nextUrl.searchParams.get("slug"));
  const content = await fetchAppShellContent({ slug });
  return respondWithCmsIcon(request, content, kind);
}
