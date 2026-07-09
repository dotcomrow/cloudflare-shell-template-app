import { NextResponse } from "next/server";
import { fetchAppShellCacheVersion, normalizeCmsContentSlug } from "@lib/cms/directus";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

export async function GET(request: NextRequest) {
  const slug = normalizeCmsContentSlug(request.nextUrl.searchParams.get("slug"));
  const version = await fetchAppShellCacheVersion({ slug });
  return NextResponse.json(version, {
    status: 200,
    headers: NO_STORE_HEADERS,
  });
}
