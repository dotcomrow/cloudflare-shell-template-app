import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 32 * 1024;

function response(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
  });
}

function probeMode(request: NextRequest): string {
  return request.nextUrl.searchParams.get("mode")?.trim().toLowerCase() || "success";
}

function probeResponse(request: NextRequest, payload: unknown = null): NextResponse {
  const mode = probeMode(request);
  if (mode === "retryable") {
    return response({ ok: false, mode, error: "Intentional retryable synchronization probe." }, 503);
  }
  if (mode === "conflict") {
    return response({ ok: false, mode, error: "Intentional synchronization conflict probe." }, 409);
  }
  return response({
    ok: true,
    mode,
    payload,
    idempotencyKey: request.headers.get("idempotency-key"),
    processedAt: new Date().toISOString(),
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return probeResponse(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const idempotencyKey = request.headers.get("idempotency-key")?.trim();
  if (!idempotencyKey) {
    return response({ ok: false, error: "An idempotency-key header is required." }, 400);
  }
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return response({ ok: false, error: "Probe payload is too large." }, 413);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return response({ ok: false, error: "Probe payload is too large." }, 413);
  }
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      return response({ ok: false, error: "Probe payload must be JSON." }, 400);
    }
  }
  return probeResponse(request, payload);
}
