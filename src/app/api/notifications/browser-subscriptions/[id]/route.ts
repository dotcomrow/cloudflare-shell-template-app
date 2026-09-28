import type { NextRequest } from "next/server";
import {
  errorResponse,
  jsonResponse,
  requestPlatformNotificationAction,
} from "../../platform-action";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_BROWSE_ACTION_NAME = "gravitee_platform_notification_api_browsebrowsersubscriptions";

function actionName(): string {
  return (
    process.env.PLATFORM_NOTIFICATION_BROWSER_SUBSCRIPTION_BROWSE_ACTION_NAME ??
    DEFAULT_BROWSE_ACTION_NAME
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

function configuredNotificationScope(): { organization_id?: string; app_id?: string } {
  const organizationId = (process.env.PLATFORM_NOTIFICATION_ORGANIZATION_ID ?? "").trim();
  const appId = (process.env.PLATFORM_NOTIFICATION_APP_ID ?? "").trim();
  return {
    ...(organizationId ? { organization_id: organizationId } : {}),
    ...(appId ? { app_id: appId } : {}),
  };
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

    const payload = await requestPlatformNotificationAction<unknown>(actionName(), {
      body: {
        query: subscriptionId,
        field: "id",
        browser_installation_id: browserInstallationId,
        limit: 10,
        scan_limit: 100,
        ...configuredNotificationScope(),
      },
    });
    const envelope = asRecord(payload) ?? {};
    const body = asRecord(envelope.body) ?? envelope;
    const subscriptions = Array.isArray(body.browser_subscriptions) ? body.browser_subscriptions : [];
    const subscription = subscriptions
      .map(asRecord)
      .find((record) =>
        asString(record?.id) === subscriptionId &&
        asString(record?.browser_installation_id) === browserInstallationId
      );
    if (!subscription) {
      return errorResponse(new Error("Matching browser subscription was not found."), "Browser subscription was not found.", 404);
    }

    return jsonResponse({
      ok: true,
      browser_subscription_id: subscriptionId,
      browser_installation_id: browserInstallationId,
      status: asString(subscription.status),
      permission: asString(subscription.permission),
      persistent: subscription.persistent === true,
      notification_link: asRecord(subscription.notification_link),
      last_seen_at: asString(subscription.last_seen_at),
      date_updated: asString(subscription.date_updated),
    });
  } catch (error) {
    return errorResponse(error, "Unable to load browser subscription.");
  }
}
