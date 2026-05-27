import { NextRequest, NextResponse } from "next/server";
import { purgeAppShellCache, refreshAppShellCache } from "@lib/cms/directus";
import { verifyRefreshBearerToken } from "@lib/auth/verifyRefreshToken";
import { createServerLogger, summarizeUrlForLog } from "@lib/cms/logging";

type AuthResult =
  | { ok: true }
  | { ok: false; reason: string };

type RefreshMode = "refresh" | "purge" | "purge-and-refresh";

const DEFAULT_REFRESH_MAX_ATTEMPTS = 4;
const DEFAULT_REFRESH_RETRY_BASE_MS = 500;
const log = createServerLogger("cache-refresh-api");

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

function readPositiveInt(value: string | undefined, fallback: number, max = 60): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.min(parsed, max);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableRefreshError(error: string | undefined): boolean {
  if (!error) {
    return false;
  }
  const normalized = error.toLowerCase();
  return (
    normalized.includes("http 429") ||
    normalized.includes("http 500") ||
    normalized.includes("http 502") ||
    normalized.includes("http 503") ||
    normalized.includes("http 504") ||
    normalized.includes("too many requests") ||
    normalized.includes("rate limit") ||
    normalized.includes("timeout") ||
    normalized.includes("mismatched_schema") ||
    normalized.includes("catalog snapshot") ||
    normalized.includes("catalog version mismatch") ||
    normalized.includes("temporarily unavailable")
  );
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
    log.warn("auth_missing_bearer_header", {
      path: request.nextUrl.pathname,
      method: request.method,
    });
    return { ok: false, reason: "Missing bearer token." };
  }

  const token = bearer.slice("Bearer ".length).trim();
  if (!token) {
    log.warn("auth_empty_bearer_token", {
      path: request.nextUrl.pathname,
      method: request.method,
    });
    return { ok: false, reason: "Bearer token is empty." };
  }

  const verification = await verifyRefreshBearerToken(token);
  if (!verification.ok) {
    console.error("[cache-refresh] auth_failed", { reason: verification.error });
    log.warn("auth_verification_failed", {
      reason: verification.error,
      path: request.nextUrl.pathname,
      method: request.method,
    });
    return { ok: false, reason: verification.error };
  }

  log.debug("auth_verified");
  return { ok: true };
}

export async function handleRefreshRequest(request: NextRequest) {
  log.info("request_received", {
    method: request.method,
    path: request.nextUrl.pathname,
    url: summarizeUrlForLog(request.nextUrl.toString()),
  });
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
  log.info("refresh_mode_resolved", { mode });
  if (mode === "purge") {
    const result = await purgeAppShellCache();
    log.info("purge_completed", { ok: result.ok, purgedEntries: result.purgedEntries ?? null });
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  }

  const maxAttempts = readPositiveInt(
    process.env.CACHE_REFRESH_MAX_ATTEMPTS,
    DEFAULT_REFRESH_MAX_ATTEMPTS,
    20,
  );
  const retryBaseMs = readPositiveInt(
    process.env.CACHE_REFRESH_RETRY_BASE_MS,
    DEFAULT_REFRESH_RETRY_BASE_MS,
    10000,
  );
  const assetBaseUrl = request.nextUrl.origin;

  let lastResult:
    | Awaited<ReturnType<typeof refreshAppShellCache>>
    | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    log.info("refresh_attempt_start", {
      attempt,
      maxAttempts,
      mode,
      assetBaseUrl: summarizeUrlForLog(assetBaseUrl),
    });
    const result =
      mode === "purge-and-refresh"
        ? await refreshAppShellCache({ purgeAll: true, assetBaseUrl })
        : await refreshAppShellCache({ assetBaseUrl });

    if (result.ok) {
      log.info("refresh_attempt_success", {
        attempt,
        maxAttempts,
        mode,
      });
      return NextResponse.json(result, { status: 200 });
    }

    lastResult = result;
    const retryable = attempt < maxAttempts && isRetryableRefreshError(result.error);
    console.error("[cache-refresh] refresh_failed", {
      attempt,
      maxAttempts,
      mode,
      retryable,
      error: result.error,
    });
    log.warn("refresh_attempt_failed", {
      attempt,
      maxAttempts,
      mode,
      retryable,
      error: result.error,
    });

    if (!retryable) {
      break;
    }

    log.info("refresh_retry_scheduled", {
      attempt,
      waitMs: retryBaseMs * 2 ** (attempt - 1),
    });
    await wait(retryBaseMs * 2 ** (attempt - 1));
  }

  log.error("refresh_exhausted", {
    mode,
    maxAttempts,
    error: lastResult?.error ?? "Refresh failed.",
  });
  return NextResponse.json(lastResult ?? { ok: false, error: "Refresh failed." }, {
    status: 500,
  });
}
