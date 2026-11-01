export const BROWSER_SUBSCRIPTION_RETRY_BASE_MS = 15_000;
export const BROWSER_SUBSCRIPTION_RETRY_MAX_MS = 5 * 60_000;
export const BROWSER_SUBSCRIPTION_RETRY_AFTER_MAX_MS = 15 * 60_000;

export class BrowserNotificationRequestError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;

  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = "BrowserNotificationRequestError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function parseRetryAfterMs(
  value: string | null,
  nowMs = Date.now(),
): number | undefined {
  const normalized = value?.trim();
  if (!normalized) {
    return undefined;
  }

  const seconds = Number(normalized);
  const delayMs = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(normalized) - nowMs;
  if (!Number.isFinite(delayMs)) {
    return undefined;
  }
  return Math.min(
    BROWSER_SUBSCRIPTION_RETRY_AFTER_MAX_MS,
    Math.max(1000, Math.ceil(delayMs)),
  );
}

export function browserSubscriptionRetryDelayMs(
  consecutiveFailures: number,
  retryAfterMs?: number,
): number {
  const failureCount = Math.max(1, Math.floor(consecutiveFailures));
  const exponentialDelay = Math.min(
    BROWSER_SUBSCRIPTION_RETRY_MAX_MS,
    BROWSER_SUBSCRIPTION_RETRY_BASE_MS * 2 ** Math.min(10, failureCount - 1),
  );
  if (retryAfterMs === undefined || !Number.isFinite(retryAfterMs)) {
    return exponentialDelay;
  }
  return Math.max(
    exponentialDelay,
    Math.min(BROWSER_SUBSCRIPTION_RETRY_AFTER_MAX_MS, Math.max(1000, retryAfterMs)),
  );
}

export function shouldAttemptBrowserSubscriptionKeepAlive(input: {
  disabled: boolean;
  platformSupported: boolean;
  hasSubscriptionId: boolean;
  permissionGranted: boolean;
  previouslyVerified: boolean;
  ready: boolean;
  available: boolean;
  registered: boolean;
}): boolean {
  if (
    input.disabled
    || !input.platformSupported
    || !input.permissionGranted
  ) {
    return false;
  }
  // A granted browser subscription can outlive its server-side record or the
  // local subscription-id cache. Keep probing so the shell can recreate the
  // durable record without requiring another permission prompt.
  if (!input.hasSubscriptionId) {
    return true;
  }
  return input.previouslyVerified || (
    input.ready && input.available && input.registered
  );
}
