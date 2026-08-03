import {
  errorResponse,
  jsonResponse,
  requestPlatformNotificationAction,
} from "../platform-action";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_ACTION_NAME = "gravitee_platform_notification_api_getbrowserpushpublickey";

function actionName(): string {
  return (process.env.PLATFORM_NOTIFICATION_VAPID_PUBLIC_KEY_ACTION_NAME ?? DEFAULT_ACTION_NAME).trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asString(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

export async function GET(): Promise<Response> {
  try {
    const payload = await requestPlatformNotificationAction<unknown>(actionName(), { body: {} });
    const envelope = asRecord(payload) ?? {};
    const body = asRecord(envelope.body) ?? envelope;
    const publicKey =
      asString(body.public_key) ||
      asString(body.publicKey) ||
      asString(body.vapid_public_key) ||
      asString(body.vapidPublicKey);
    if (!publicKey) {
      return errorResponse(new Error("Browser push VAPID public key is not configured."), "Browser push VAPID public key is not configured.", 503);
    }
    return jsonResponse({ ok: true, public_key: publicKey });
  } catch (error) {
    return errorResponse(error, "Unable to load browser push public key.");
  }
}
