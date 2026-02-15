import { NextRequest, NextResponse } from "next/server";
import { refreshAppShellCache } from "@lib/cms/directus";

export const runtime = "edge";

function authorized(request: NextRequest): boolean {
  const expectedToken = process.env.DIRECTUS_CACHE_REFRESH_TOKEN ?? "";
  if (!expectedToken) {
    return false;
  }

  const bearer = request.headers.get("authorization") ?? "";
  if (bearer.startsWith("Bearer ")) {
    return bearer.slice("Bearer ".length).trim() === expectedToken;
  }

  const headerToken = request.headers.get("x-cache-refresh-token") ?? "";
  return headerToken.trim() === expectedToken;
}

async function handleRefresh(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Unauthorized",
      },
      { status: 401 },
    );
  }

  const result = await refreshAppShellCache();
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}

export async function POST(request: NextRequest) {
  return handleRefresh(request);
}

export async function GET(request: NextRequest) {
  return handleRefresh(request);
}
