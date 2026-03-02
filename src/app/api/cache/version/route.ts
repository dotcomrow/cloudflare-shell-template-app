import { NextResponse } from "next/server";
import { fetchAppShellCacheVersion } from "@lib/cms/directus";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

export async function GET() {
  const version = await fetchAppShellCacheVersion();
  return NextResponse.json(version, {
    status: 200,
    headers: NO_STORE_HEADERS,
  });
}

