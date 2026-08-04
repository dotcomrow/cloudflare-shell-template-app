import type { NextRequest } from "next/server";
import {
  errorResponse,
  jsonResponse,
  requestPlatformNotificationAction,
} from "../../../platform-action";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_ACTION_NAME = "gravitee_platform_notification_api_patchbrowsersubscriptionlifecycle";
const MAX_BODY_BYTES = 12 * 1024;

function actionName(): string {
  return (process.env.PLATFORM_NOTIFICATION_BROWSER_SUBSCRIPTION_LIFECYCLE_ACTION_NAME ?? DEFAULT_ACTION_NAME).trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asString(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function sameOriginRequest(request: NextRequest): boolean {
  const origin = asString(request.headers.get("origin"));
  if (!origin) {
    return true;
  }
  const host =
    asString(request.headers.get("x-forwarded-host")) ||
    asString(request.headers.get("host"));
  if (!host) {
    return false;
  }
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

async function readJsonBody(request: NextRequest): Promise<Record<string, unknown>> {
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    throw Object.assign(new Error("Browser subscription lifecycle payload is too large."), { status: 413 });
  }
  const parsed = JSON.parse(rawBody || "{}") as unknown;
  const record = asRecord(parsed);
  if (!record) {
    throw Object.assign(new Error("Browser subscription lifecycle payload must be an object."), { status: 400 });
  }
  return record;
}

function requestStatus(error: unknown): number {
  const maybeStatus = typeof error === "object" && error !== null
    ? Number((error as { status?: unknown }).status)
    : 0;
  return Number.isInteger(maybeStatus) && maybeStatus >= 400 && maybeStatus <= 599
    ? maybeStatus
    : 500;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    if (!sameOriginRequest(request)) {
      return errorResponse(new Error("Origin is not allowed."), "Origin is not allowed.", 403);
    }
    const { id } = await context.params;
    const subscriptionId = asString(id);
    if (!subscriptionId) {
      return errorResponse(new Error("Browser subscription id is required."), "Browser subscription id is required.", 400);
    }

    const body = await readJsonBody(request);
    const metadata = asRecord(body.metadata) ?? {};
    const payload = await requestPlatformNotificationAction<unknown>(actionName(), {
      id: subscriptionId,
      body: {
        status: "disabled",
        reason: asString(body.reason) || "disabled_by_user",
        message: asString(body.message) || "Browser notifications were disabled from the shell notification settings.",
        metadata,
      },
    });
    return jsonResponse(payload);
  } catch (error) {
    return errorResponse(error, "Unable to update browser push subscription lifecycle.", requestStatus(error));
  }
}
