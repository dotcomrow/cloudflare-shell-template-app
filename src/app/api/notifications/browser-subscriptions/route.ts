import type { NextRequest } from "next/server";
import {
  errorResponse,
  jsonResponse,
  requestPlatformNotificationAction,
} from "../platform-action";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_ACTION_NAME = "gravitee_platform_notification_api_upsertbrowsersubscription";
const MAX_BODY_BYTES = 24 * 1024;

function actionName(): string {
  return (process.env.PLATFORM_NOTIFICATION_BROWSER_SUBSCRIPTION_ACTION_NAME ?? DEFAULT_ACTION_NAME).trim();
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
    throw Object.assign(new Error("Browser subscription payload is too large."), { status: 413 });
  }
  const parsed = JSON.parse(rawBody || "{}") as unknown;
  const record = asRecord(parsed);
  if (!record) {
    throw Object.assign(new Error("Browser subscription payload must be an object."), { status: 400 });
  }
  return record;
}

function validateSubscription(input: Record<string, unknown>): void {
  const permission = asString(input.permission);
  const supported = input.supported === true;
  const capabilities = asRecord(input.capabilities);
  const subscription = asRecord(input.subscription);
  const endpoint = asString(subscription?.endpoint);
  const keys = asRecord(subscription?.keys);
  const fallbackRequired = capabilities?.fallback_required === true;
  const registrationStatus = asString(capabilities?.registration_status);
  const disabledByUser = capabilities?.disabled_by_user === true || registrationStatus === "disabled";
  const clientSecret = asString(input.browser_subscription_client_secret);

  if (!isBrowserPermission(permission)) {
    throw Object.assign(new Error("Browser notification permission state is invalid."), { status: 400 });
  }
  if (!capabilities) {
    throw Object.assign(new Error("Browser notification capabilities are required."), { status: 400 });
  }
  if (!asString(input.browser_installation_id)) {
    throw Object.assign(new Error("Browser installation id is required."), { status: 400 });
  }
  if (clientSecret && clientSecret.length < 32) {
    throw Object.assign(new Error("Browser subscription ownership token is invalid."), { status: 400 });
  }

  if (!subscription) {
    if (permission === "granted" && supported && !fallbackRequired && registrationStatus !== "failed" && !disabledByUser) {
      throw Object.assign(new Error("Browser push subscription is required after permission is granted."), { status: 400 });
    }
    return;
  }

  if (permission !== "granted" || !supported) {
    throw Object.assign(new Error("Browser push subscription cannot be registered unless push is supported and permission is granted."), { status: 400 });
  }
  if (!endpoint || !endpoint.startsWith("https://") || !asString(keys?.p256dh) || !asString(keys?.auth)) {
    throw Object.assign(new Error("Browser push subscription is missing encryption keys."), { status: 400 });
  }
}

function requestStatus(error: unknown): number {
  const maybeStatus = typeof error === "object" && error !== null
    ? Number((error as { status?: unknown }).status)
    : 0;
  return Number.isInteger(maybeStatus) && maybeStatus >= 400 && maybeStatus <= 599
    ? maybeStatus
    : 500;
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    if (!sameOriginRequest(request)) {
      return errorResponse(new Error("Origin is not allowed."), "Origin is not allowed.", 403);
    }
    const body = await readJsonBody(request);
    validateSubscription(body);
    const forwardedBody = { ...body };
    delete forwardedBody.organization_id;
    delete forwardedBody.app_id;
    const payload = await requestPlatformNotificationAction<unknown>(actionName(), {
      body: {
        ...forwardedBody,
        ...configuredNotificationScope(),
        source: asString(body.source) || "suncoast-shell-app",
      },
    });
    const envelope = asRecord(payload) ?? {};
    const payloadBody = asRecord(envelope.body) ?? envelope;
    if (payloadBody.ok === false) {
      return errorResponse(
        new Error(asString(payloadBody.error) || "Unable to register browser push subscription."),
        "Unable to register browser push subscription.",
        502,
      );
    }
    return jsonResponse(payload);
  } catch (error) {
    return errorResponse(error, "Unable to register browser push subscription.", requestStatus(error));
  }
}
