import type { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { BROWSER_SUBSCRIPTION_OWNERSHIP_STALE_ERROR_CODE } from "../../../browserNotificationRetry";
import {
  errorResponse,
  jsonResponse,
  requestPlatformNotificationAction,
} from "../platform-action";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_ACTION_NAME = "gravitee_platform_notification_api_upsertbrowsersubscription";
const MAX_BODY_BYTES = 24 * 1024;
const BROWSER_REQUEST_HEADER = "x-suncoast-browser-request";
const OWNERSHIP_COOKIE_NAME = "suncoast_browser_subscription_proof";
const OWNERSHIP_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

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

function browserMutationRequest(request: NextRequest): boolean {
  const fetchSite = asString(request.headers.get("sec-fetch-site")).toLowerCase();
  const fetchMode = asString(request.headers.get("sec-fetch-mode")).toLowerCase();
  return sameOriginRequest(request) &&
    request.headers.get(BROWSER_REQUEST_HEADER) === "1" &&
    fetchSite === "same-origin" &&
    (fetchMode === "cors" || fetchMode === "same-origin");
}

function ownershipCookieValue(subscriptionId: string, installationId: string, secret: string): string {
  return Buffer.from(JSON.stringify({ subscriptionId, installationId, secret }), "utf8").toString("base64url");
}

function ownershipCookie(request: NextRequest): {
  subscriptionId: string;
  installationId: string;
  secret: string;
} | null {
  const encoded = asString(request.cookies.get(OWNERSHIP_COOKIE_NAME)?.value);
  if (!encoded) return null;
  try {
    const parsed = asRecord(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")));
    const subscriptionId = asString(parsed?.subscriptionId);
    const installationId = asString(parsed?.installationId);
    const secret = asString(parsed?.secret);
    return subscriptionId && installationId && secret.length >= 32
      ? { subscriptionId, installationId, secret }
      : null;
  } catch {
    return null;
  }
}

function ownershipCookieHeader(value: string): string {
  return `${OWNERSHIP_COOKIE_NAME}=${value}; Path=/; Max-Age=${OWNERSHIP_COOKIE_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Strict`;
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

  if (!isBrowserPermission(permission)) {
    throw Object.assign(new Error("Browser notification permission state is invalid."), { status: 400 });
  }
  if (!capabilities) {
    throw Object.assign(new Error("Browser notification capabilities are required."), { status: 400 });
  }
  if (!asString(input.browser_installation_id)) {
    throw Object.assign(new Error("Browser installation id is required."), { status: 400 });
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
    if (!browserMutationRequest(request)) {
      return errorResponse(new Error("A same-origin browser request is required."), "Browser request verification failed.", 403);
    }
    const body = await readJsonBody(request);
    validateSubscription(body);
    const installationId = asString(body.browser_installation_id);
    const existingProof = ownershipCookie(request);
    if (
      existingProof &&
      existingProof.installationId !== installationId
    ) {
      return errorResponse(new Error("Browser subscription ownership proof does not match this browser."), "Browser subscription ownership proof does not match this browser.", 403);
    }
    const clientSecret = existingProof?.secret ?? `${randomUUID()}-${randomUUID()}`;
    const forwardedBody = { ...body };
    delete forwardedBody.organization_id;
    delete forwardedBody.app_id;
    delete forwardedBody.browser_subscription_client_secret;
    const payload = await requestPlatformNotificationAction<unknown>(actionName(), {
      body: {
        ...forwardedBody,
        ...configuredNotificationScope(),
        source: asString(body.source) || "suncoast-shell-app",
        browser_subscription_client_secret: clientSecret,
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
    const subscriptionId = asString(payloadBody.browser_subscription_id);
    const response = jsonResponse(payload);
    if (subscriptionId && installationId && clientSecret) {
      response.headers.append("set-cookie", ownershipCookieHeader(
        ownershipCookieValue(subscriptionId, installationId, clientSecret),
      ));
    }
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/Upstream HTTP 403\b/i.test(message)) {
      return jsonResponse({
        ok: false,
        code: BROWSER_SUBSCRIPTION_OWNERSHIP_STALE_ERROR_CODE,
        error: "This browser subscription no longer has a matching ownership proof. Subscribe again to replace it.",
      }, { status: 403 });
    }
    if (/Upstream HTTP 409\b/i.test(message)) {
      return errorResponse(
        new Error("This browser subscription conflicts with another active browser endpoint. Reset browser notifications and try again."),
        "This browser subscription could not be registered.",
        409,
      );
    }
    return errorResponse(error, "Unable to register browser push subscription.", requestStatus(error));
  }
}
