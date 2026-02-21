import { NextRequest, NextResponse } from "next/server";
import { refreshAppShellCache } from "@lib/cms/directus";
import { verifyRefreshBearerToken } from "@lib/auth/verifyRefreshToken";

type AuthResult =
  | { ok: true }
  | { ok: false; reason: string };

function shouldExposeAuthReason(): boolean {
  const value = (process.env.CACHE_REFRESH_AUTH_DEBUG ?? "").trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

async function authorized(request: NextRequest): Promise<AuthResult> {
  const bearer = request.headers.get("authorization") ?? "";
  if (!bearer.startsWith("Bearer ")) {
    return { ok: false, reason: "Missing bearer token." };
  }

  const token = bearer.slice("Bearer ".length).trim();
  if (!token) {
    return { ok: false, reason: "Bearer token is empty." };
  }

  const verification = await verifyRefreshBearerToken(token);
  if (!verification.ok) {
    console.error("[cache-refresh] auth_failed", { reason: verification.error });
    return { ok: false, reason: verification.error };
  }

  return { ok: true };
}

async function handleRefresh(request: NextRequest) {
  const auth = await authorized(request);
  if (!auth.ok) {
    const body: Record<string, unknown> = {
      ok: false,
      error: "Unauthorized",
    };
    if (shouldExposeAuthReason()) {
      body.reason = auth.reason;
    }

    return NextResponse.json(
      body,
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
