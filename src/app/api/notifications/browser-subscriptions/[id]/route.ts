import type { NextRequest } from "next/server";
import {
  errorResponse,
  jsonResponse,
  requestPlatformNotificationAction,
} from "../../platform-action";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_RESOLVE_ACTION_NAME = "gravitee_platform_notification_api_resolvebrowsersubscription";
const DEFAULT_DELETE_ACTION_NAME = "gravitee_platform_notification_api_deletebrowsersubscription";
const MAX_BODY_BYTES = 12 * 1024;
const BROWSER_REQUEST_HEADER = "x-suncoast-browser-request";
const OWNERSHIP_COOKIE_NAME = "suncoast_browser_subscription_proof";
const OWNERSHIP_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

function actionName(): string {
  return (
    process.env.PLATFORM_NOTIFICATION_BROWSER_SUBSCRIPTION_RESOLVE_ACTION_NAME ??
    DEFAULT_RESOLVE_ACTION_NAME
  ).trim();
}

function ownershipCookieValue(subscriptionId: string, installationId: string, secret: string): string {
  return Buffer.from(JSON.stringify({ subscriptionId, installationId, secret }), "utf8").toString("base64url");
}

function ownershipCookieHeader(value: string): string {
  return `${OWNERSHIP_COOKIE_NAME}=${value}; Path=/; Max-Age=${OWNERSHIP_COOKIE_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Strict`;
}

function deleteActionName(): string {
  return (
    process.env.PLATFORM_NOTIFICATION_BROWSER_SUBSCRIPTION_DELETE_ACTION_NAME ??
    DEFAULT_DELETE_ACTION_NAME
  ).trim();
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
  if (!origin) return true;
  const host = asString(request.headers.get("x-forwarded-host")) || asString(request.headers.get("host"));
  if (!host) return false;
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

async function readJsonBody(request: NextRequest): Promise<Record<string, unknown>> {
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    throw Object.assign(new Error("Browser subscription preference payload is too large."), { status: 413 });
  }
  const parsed = JSON.parse(rawBody || "{}") as unknown;
  const record = asRecord(parsed);
  if (!record) {
    throw Object.assign(new Error("Browser subscription preference payload must be an object."), { status: 400 });
  }
  return record;
}

function requestStatus(error: unknown): number {
  const message = error instanceof Error ? error.message : "";
  if (/\b404\b|not found/i.test(message)) {
    return 404;
  }
  const maybeStatus = typeof error === "object" && error !== null
    ? Number((error as { status?: unknown }).status)
    : 0;
  return Number.isInteger(maybeStatus) && maybeStatus >= 400 && maybeStatus <= 599 ? maybeStatus : 500;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const { id } = await context.params;
    const subscriptionId = asString(id);
    const browserInstallationId = asString(request.nextUrl.searchParams.get("browser_installation_id"));
    if (!subscriptionId || !browserInstallationId) {
      return errorResponse(
        new Error("Browser subscription id and installation id are required."),
        "Browser subscription identity is required.",
        400,
      );
    }
    const proof = ownershipCookie(request);
    if (!proof || proof.subscriptionId !== subscriptionId || proof.installationId !== browserInstallationId) {
      return errorResponse(new Error("Browser subscription was not found."), "Browser subscription was not found.", 404);
    }

    const payload = await requestPlatformNotificationAction<unknown>(actionName(), {
      body: {
        browser_subscription_id: subscriptionId,
        browser_installation_id: browserInstallationId,
        browser_subscription_client_secret: proof.secret,
      },
    });
    const envelope = asRecord(payload) ?? {};
    const body = asRecord(envelope.body) ?? envelope;
    if (body.ok === false) {
      const message = asString(body.error) || "Browser subscription was not found.";
      return errorResponse(
        new Error(message),
        "Browser subscription was not found.",
        /\b404\b|not found/i.test(message) ? 404 : 502,
      );
    }
    if (
      asString(body.browser_subscription_id) !== subscriptionId ||
      asString(body.browser_installation_id) !== browserInstallationId
    ) {
      return errorResponse(new Error("Matching browser subscription was not found."), "Browser subscription was not found.", 404);
    }

    const response = jsonResponse({
      ok: true,
      browser_subscription_id: subscriptionId,
      browser_installation_id: browserInstallationId,
      status: asString(body.status),
      permission: asString(body.permission),
      routine_notifications_enabled: body.routine_notifications_enabled !== false,
      notification_link: asRecord(body.notification_link),
      last_seen_at: asString(body.last_seen_at),
      date_updated: asString(body.date_updated),
    });
    response.headers.append("set-cookie", ownershipCookieHeader(
      ownershipCookieValue(subscriptionId, browserInstallationId, proof.secret),
    ));
    return response;
  } catch (error) {
    return errorResponse(error, "Unable to load browser subscription.", requestStatus(error));
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    if (!browserMutationRequest(request)) {
      return errorResponse(new Error("A same-origin browser request is required."), "Browser request verification failed.", 403);
    }
    const { id } = await context.params;
    const subscriptionId = asString(id);
    const body = await readJsonBody(request);
    const browserInstallationId = asString(body.browser_installation_id);
    const proof = ownershipCookie(request);
    if (!subscriptionId || !browserInstallationId) {
      return errorResponse(new Error("Browser subscription id and installation id are required."), "Browser subscription identity is required.", 400);
    }
    if (!proof || proof.subscriptionId !== subscriptionId || proof.installationId !== browserInstallationId) {
      return errorResponse(new Error("Browser subscription ownership proof is required."), "Browser subscription ownership proof is required.", 403);
    }
    const payload = await requestPlatformNotificationAction<unknown>(deleteActionName(), {
      body: {
        browser_subscription_id: subscriptionId,
        browser_installation_id: browserInstallationId,
        browser_subscription_client_secret: proof.secret,
        routine_notifications_enabled: body.routine_notifications_enabled === true,
      },
    });
    const envelope = asRecord(payload) ?? {};
    const payloadBody = asRecord(envelope.body) ?? envelope;
    if (payloadBody.ok === false) {
      return errorResponse(new Error(asString(payloadBody.error) || "Unable to update communication preferences."), "Unable to update communication preferences.", 502);
    }
    const response = jsonResponse(payload);
    response.headers.append("set-cookie", ownershipCookieHeader(
      ownershipCookieValue(subscriptionId, browserInstallationId, proof.secret),
    ));
    return response;
  } catch (error) {
    return errorResponse(error, "Unable to update communication preferences.", requestStatus(error));
  }
}

// PATCH is the non-destructive preference API used by current shells. DELETE is
// retained as a compatibility alias for already-deployed clients.
export const PATCH = DELETE;
