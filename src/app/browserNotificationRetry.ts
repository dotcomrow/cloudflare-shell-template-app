export const BROWSER_SUBSCRIPTION_RETRY_BASE_MS = 15_000;
export const BROWSER_SUBSCRIPTION_RETRY_MAX_MS = 5 * 60_000;
export const BROWSER_SUBSCRIPTION_RETRY_AFTER_MAX_MS = 15 * 60_000;
export const BROWSER_SUBSCRIPTION_OWNERSHIP_STALE_ERROR_CODE = "browser_subscription_ownership_stale";

export class BrowserNotificationRequestError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly code?: string;

  constructor(message: string, status: number, retryAfterMs?: number, code?: string) {
    super(message);
    this.name = "BrowserNotificationRequestError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.code = code;
  }
}

export function isValidBrowserNotificationEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function browserSubscriptionRegistrationEmail(input: {
  profileEmail: string;
  linkPersistent: boolean;
  linkDisplayName: string;
}): string {
  const linkEmail = input.linkPersistent
    ? input.linkDisplayName.trim().toLowerCase()
    : "";
  if (isValidBrowserNotificationEmail(linkEmail)) {
    return linkEmail;
  }

  const profileEmail = input.profileEmail.trim().toLowerCase();
  return isValidBrowserNotificationEmail(profileEmail) ? profileEmail : "";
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

export function shouldAttemptBrowserSubscriptionStartupRecovery(input: {
  authReady: boolean;
  disabled: boolean;
  platformSupported: boolean;
  permissionGranted: boolean;
}): boolean {
  return input.authReady
    && !input.disabled
    && input.platformSupported
    && input.permissionGranted;
}

export function shouldEnableBrowserNotificationSubscribe(input: {
  serviceWorkerReady: boolean;
  canRequestPermission: boolean;
  alreadyReady: boolean;
  busy: boolean;
  emailValidationPending: boolean;
}): boolean {
  return input.serviceWorkerReady
    && (input.canRequestPermission || input.alreadyReady)
    && !input.busy
    && !input.emailValidationPending;
}

export function browserSubscriptionRecoveryAction(input: {
  disabled: boolean;
  platformSupported: boolean;
  permissionGranted: boolean;
  hasBrowserSubscription: boolean;
}): "skip" | "reuse" | "renew" {
  if (
    input.disabled
    || !input.platformSupported
    || !input.permissionGranted
  ) {
    return "skip";
  }
  return input.hasBrowserSubscription ? "reuse" : "renew";
}

export function shouldReplaceBrowserSubscriptionAfterRegistrationFailure(input: {
  message: string;
  status?: number;
  code?: string;
  explicit: boolean;
}): boolean {
  const message = input.message.trim().toLowerCase();
  if (
    input.explicit
    && input.status === 403
    && input.code === BROWSER_SUBSCRIPTION_OWNERSHIP_STALE_ERROR_CODE
  ) {
    return true;
  }
  if (input.status !== undefined && input.status !== 409) return false;
  return message.includes("already registered")
    || message.includes("conflicts with another active browser endpoint")
    || message.includes("endpoint_hash")
    || message.includes("unique");
}

export function backendStatusRequiresBrowserSubscriptionRenewal(status: string): boolean {
  const normalized = status.trim().toLowerCase();
  return normalized === "disabled" || normalized === "expired";
}
