import { NextRequest, NextResponse } from "next/server";
import { purgeAppShellCache, refreshAppShellCache } from "@lib/cms/directus";
import { verifyRefreshBearerToken } from "@lib/auth/verifyRefreshToken";

type AuthResult =
  | { ok: true }
  | { ok: false; reason: string };

type RefreshMode = "refresh" | "purge" | "purge-and-refresh";

function shouldExposeAuthReason(): boolean {
  const value = (process.env.CACHE_REFRESH_AUTH_DEBUG ?? "").trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

function normalizeRefreshMode(value: string | undefined): RefreshMode | null {
  if (!value) {
    return null;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "refresh") {
    return "refresh";
  }
  if (normalized === "purge" || normalized === "clear") {
    return "purge";
  }
  if (
    normalized === "purge-and-refresh" ||
    normalized === "clear-and-refresh" ||
    normalized === "refresh-all"
  ) {
    return "purge-and-refresh";
  }

  return null;
}

function readDefaultRefreshMode(): RefreshMode {
  const explicit = normalizeRefreshMode(process.env.DIRECTUS_CACHE_REFRESH_MODE_DEFAULT);
  return explicit ?? "purge-and-refresh";
}

function readBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return null;
}

async function resolveRefreshMode(request: NextRequest): Promise<RefreshMode> {
  const queryMode = normalizeRefreshMode(request.nextUrl.searchParams.get("mode") ?? undefined);
  if (queryMode) {
    return queryMode;
  }

  if (request.method === "POST") {
    try {
      const payload = (await request.clone().json()) as Record<string, unknown>;
      const bodyMode = normalizeRefreshMode(
        typeof payload.mode === "string" ? payload.mode : undefined,
      );
      if (bodyMode) {
        return bodyMode;
      }

      const purgeAll = readBoolean(payload.purge_all);
      if (purgeAll === true) {
        return "purge-and-refresh";
      }
      if (purgeAll === false) {
        return "refresh";
      }
    } catch {
      // ignore non-JSON body
    }
  }

  return readDefaultRefreshMode();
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

  const mode = await resolveRefreshMode(request);
  if (mode === "purge") {
    const result = await purgeAppShellCache();
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  }

  const result =
    mode === "purge-and-refresh"
      ? await refreshAppShellCache({ purgeAll: true })
      : await refreshAppShellCache();
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}

export async function POST(request: NextRequest) {
  return handleRefresh(request);
}

export async function GET(request: NextRequest) {
  return handleRefresh(request);
}
