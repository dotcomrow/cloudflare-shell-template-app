import { NextRequest, NextResponse } from "next/server";
import { refreshAppShellCache } from "@lib/cms/directus";
import { verifyRefreshBearerToken } from "@lib/auth/verifyRefreshToken";

export const runtime = "edge";

async function authorized(request: NextRequest): Promise<boolean> {
  const bearer = request.headers.get("authorization") ?? "";
  if (!bearer.startsWith("Bearer ")) {
    return false;
  }

  const token = bearer.slice("Bearer ".length).trim();
  if (!token) {
    return false;
  }

  const verification = await verifyRefreshBearerToken(token);
  return verification.ok;
}

async function handleRefresh(request: NextRequest) {
  if (!(await authorized(request))) {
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
