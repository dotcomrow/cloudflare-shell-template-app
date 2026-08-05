import type { NextRequest } from "next/server";
import {
  errorResponse,
  jsonResponse,
  requestPlatformNotificationAction,
} from "../../../platform-action";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_UPSERT_ACTION_NAME = "gravitee_platform_notification_api_upsertbrowsersubscription";
const MAX_BODY_BYTES = 12 * 1024;

function actionName(): string {
  return (process.env.PLATFORM_NOTIFICATION_BROWSER_SUBSCRIPTION_ACTION_NAME ?? DEFAULT_UPSERT_ACTION_NAME).trim();
}

function configuredNotificationScope(): { organization_id?: string; app_id?: string } {
  const organizationId = (process.env.PLATFORM_NOTIFICATION_ORGANIZATION_ID ?? "").trim();
  const appId = (process.env.PLATFORM_NOTIFICATION_APP_ID ?? "").trim();
  return {
    ...(organizationId ? { organization_id: organizationId } : {}),
    ...(appId ? { app_id: appId } : {}),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asString(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function isBrowserPermission(value: string): boolean {
  return value === "granted" || value === "denied" || value === "default" || value === "unsupported";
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
    const browserInstallationId = asString(body.browser_installation_id);
    const clientSecret = asString(body.browser_subscription_client_secret);
    if (!browserInstallationId) {
      return errorResponse(new Error("Browser installation id is required."), "Browser installation id is required.", 400);
    }
    if (clientSecret.length < 32) {
      return errorResponse(new Error("Browser subscription ownership token is required."), "Browser subscription ownership token is required.", 400);
    }
    const metadata = asRecord(body.metadata) ?? {};
    const bodyCapabilities = asRecord(body.capabilities) ?? {};
    const permission = isBrowserPermission(asString(body.permission))
      ? asString(body.permission)
      : "granted";
    const supported = typeof body.supported === "boolean" ? body.supported : true;
    const userAgent = asString(body.user_agent) || asString(request.headers.get("user-agent"));
    const payload = await requestPlatformNotificationAction<unknown>(actionName(), {
      body: {
        source: asString(body.source) || "suncoast-shell-app",
        browser_installation_id: browserInstallationId,
        browser_subscription_id: subscriptionId,
        browser_subscription_client_secret: clientSecret,
        user_id: asString(body.user_id) || undefined,
        user_email: asString(body.user_email) || undefined,
        user_phone: asString(body.user_phone) || undefined,
        user_agent: userAgent || undefined,
        permission,
        supported,
        fallback_channels: ["email", "sms"],
        metadata: {
          ...metadata,
          lifecycle_subscription_id: subscriptionId,
          lifecycle_reason: asString(body.reason) || "disabled_by_user",
          lifecycle_message: asString(body.message) || "Browser notifications were disabled from the shell notification settings.",
          lifecycle_updated_at: new Date().toISOString(),
        },
        capabilities: {
          ...bodyCapabilities,
          source: asString(body.source) || "suncoast-shell-app",
          browser_installation_id: browserInstallationId,
          supported,
          available: false,
          reason: "disabled_by_user",
          fallback_required: true,
          fallback_reason: "disabled_by_user",
          permission,
          registration_status: "disabled",
          registration_error: null,
          disabled_by_user: true,
          lifecycle_subscription_id: subscriptionId,
          user_agent: userAgent || undefined,
        },
        ...configuredNotificationScope(),
      },
    });
    return jsonResponse(payload);
  } catch (error) {
    return errorResponse(error, "Unable to update browser push subscription lifecycle.", requestStatus(error));
  }
}
