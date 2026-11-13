import assert from "node:assert/strict";
import test from "node:test";
import {
  BROWSER_SUBSCRIPTION_RETRY_AFTER_MAX_MS,
  BROWSER_SUBSCRIPTION_RETRY_MAX_MS,
  BROWSER_SUBSCRIPTION_OWNERSHIP_STALE_ERROR_CODE,
  backendStatusRequiresBrowserSubscriptionRenewal,
  browserSubscriptionRegistrationEmail,
  browserSubscriptionRecoveryAction,
  browserSubscriptionRetryDelayMs,
  isValidBrowserNotificationEmail,
  parseRetryAfterMs,
  shouldAttemptBrowserSubscriptionKeepAlive,
  shouldAttemptBrowserSubscriptionStartupRecovery,
  shouldEnableBrowserNotificationSubscribe,
  shouldReplaceBrowserSubscriptionAfterRegistrationFailure,
} from "./browserNotificationRetry";

test("validates browser notification email addresses", () => {
  assert.equal(isValidBrowserNotificationEmail("person@example.com"), true);
  assert.equal(isValidBrowserNotificationEmail("not-an-email"), false);
  assert.equal(isValidBrowserNotificationEmail(""), false);
});

test("uses a saved external notification email before the authenticated profile", () => {
  assert.equal(browserSubscriptionRegistrationEmail({
    profileEmail: "profile@example.com",
    linkPersistent: true,
    linkDisplayName: " External@Example.com ",
  }), "external@example.com");
});

test("uses the authenticated profile email when no persistent browser link exists", () => {
  assert.equal(browserSubscriptionRegistrationEmail({
    profileEmail: " Internal@Example.com ",
    linkPersistent: false,
    linkDisplayName: "",
  }), "internal@example.com");
});

test("does not register an anonymous subscription without a saved valid email", () => {
  assert.equal(browserSubscriptionRegistrationEmail({
    profileEmail: "",
    linkPersistent: false,
    linkDisplayName: "visitor@example.com",
  }), "");
  assert.equal(browserSubscriptionRegistrationEmail({
    profileEmail: "",
    linkPersistent: true,
    linkDisplayName: "invalid",
  }), "");
});

test("parses Retry-After seconds and HTTP dates", () => {
  assert.equal(parseRetryAfterMs("30", 0), 30_000);
  assert.equal(
    parseRetryAfterMs("Thu, 01 Jan 1970 00:01:00 GMT", 30_000),
    30_000,
  );
});

test("bounds invalid, expired, and excessive Retry-After values", () => {
  assert.equal(parseRetryAfterMs("invalid", 0), undefined);
  assert.equal(parseRetryAfterMs("0", 0), 1000);
  assert.equal(
    parseRetryAfterMs("999999", 0),
    BROWSER_SUBSCRIPTION_RETRY_AFTER_MAX_MS,
  );
});

test("uses bounded exponential retry delay and honors longer Retry-After", () => {
  assert.equal(browserSubscriptionRetryDelayMs(1), 15_000);
  assert.equal(browserSubscriptionRetryDelayMs(2), 30_000);
  assert.equal(browserSubscriptionRetryDelayMs(3, 120_000), 120_000);
  assert.equal(browserSubscriptionRetryDelayMs(99), BROWSER_SUBSCRIPTION_RETRY_MAX_MS);
});

test("continues keep-alive after a verified subscription enters an error state", () => {
  assert.equal(shouldAttemptBrowserSubscriptionKeepAlive({
    disabled: false,
    platformSupported: true,
    hasSubscriptionId: true,
    permissionGranted: true,
    previouslyVerified: true,
    ready: false,
    available: false,
    registered: false,
  }), true);
});

test("does not keep alive disabled, unverified, or unavailable subscriptions", () => {
  const base = {
    disabled: false,
    platformSupported: true,
    hasSubscriptionId: true,
    permissionGranted: true,
    previouslyVerified: false,
    ready: false,
    available: false,
    registered: false,
  };
  assert.equal(shouldAttemptBrowserSubscriptionKeepAlive(base), false);
  assert.equal(shouldAttemptBrowserSubscriptionKeepAlive({
    ...base,
    previouslyVerified: true,
    disabled: true,
  }), false);
});

test("recreates a missing server record when browser permission remains granted", () => {
  assert.equal(shouldAttemptBrowserSubscriptionKeepAlive({
    disabled: false,
    platformSupported: true,
    hasSubscriptionId: false,
    permissionGranted: true,
    previouslyVerified: false,
    ready: false,
    available: false,
    registered: false,
  }), true);
});

test("starts subscription recovery only after authentication and browser capability are ready", () => {
  const recoverable = {
    authReady: true,
    disabled: false,
    platformSupported: true,
    permissionGranted: true,
  };
  assert.equal(shouldAttemptBrowserSubscriptionStartupRecovery(recoverable), true);
  assert.equal(shouldAttemptBrowserSubscriptionStartupRecovery({
    ...recoverable,
    authReady: false,
  }), false);
  assert.equal(shouldAttemptBrowserSubscriptionStartupRecovery({
    ...recoverable,
    disabled: true,
  }), false);
  assert.equal(shouldAttemptBrowserSubscriptionStartupRecovery({
    ...recoverable,
    permissionGranted: false,
  }), false);
});

test("keeps Subscribe disabled until the service worker is ready", () => {
  const readyToSubscribe = {
    serviceWorkerReady: true,
    canRequestPermission: true,
    alreadyReady: false,
    busy: false,
    emailValidationPending: false,
  };
  assert.equal(shouldEnableBrowserNotificationSubscribe(readyToSubscribe), true);
  assert.equal(shouldEnableBrowserNotificationSubscribe({
    ...readyToSubscribe,
    serviceWorkerReady: false,
  }), false);
  assert.equal(shouldEnableBrowserNotificationSubscribe({
    ...readyToSubscribe,
    busy: true,
  }), false);
  assert.equal(shouldEnableBrowserNotificationSubscribe({
    ...readyToSubscribe,
    emailValidationPending: true,
  }), false);
});

test("renews a missing browser subscription without another permission request", () => {
  const recoverable = {
    disabled: false,
    platformSupported: true,
    permissionGranted: true,
    hasBrowserSubscription: false,
  };
  assert.equal(browserSubscriptionRecoveryAction(recoverable), "renew");
  assert.equal(browserSubscriptionRecoveryAction({
    ...recoverable,
    hasBrowserSubscription: true,
  }), "reuse");
  assert.equal(browserSubscriptionRecoveryAction({
    ...recoverable,
    permissionGranted: false,
  }), "skip");
});

test("replaces a browser subscription only for a proven endpoint conflict", () => {
  assert.equal(shouldReplaceBrowserSubscriptionAfterRegistrationFailure({
    message: "This browser subscription conflicts with another active browser endpoint.",
    status: 409,
    explicit: false,
  }), true);
  assert.equal(shouldReplaceBrowserSubscriptionAfterRegistrationFailure({
    message: "Browser subscription ownership proof does not match this browser.",
    status: 403,
    explicit: true,
  }), false);
  assert.equal(shouldReplaceBrowserSubscriptionAfterRegistrationFailure({
    message: "Internal error",
    status: 500,
    explicit: true,
  }), false);
});

test("replaces a stale ownership subscription only after an explicit subscribe action", () => {
  const staleOwnershipFailure = {
    message: "This browser subscription no longer has a matching ownership proof.",
    status: 403,
    code: BROWSER_SUBSCRIPTION_OWNERSHIP_STALE_ERROR_CODE,
  };
  assert.equal(shouldReplaceBrowserSubscriptionAfterRegistrationFailure({
    ...staleOwnershipFailure,
    explicit: true,
  }), true);
  assert.equal(shouldReplaceBrowserSubscriptionAfterRegistrationFailure({
    ...staleOwnershipFailure,
    explicit: false,
  }), false);
});

test("does not rotate subscriptions for unrelated explicit 403 responses", () => {
  assert.equal(shouldReplaceBrowserSubscriptionAfterRegistrationFailure({
    message: "Forbidden",
    status: 403,
    code: "forbidden",
    explicit: true,
  }), false);
});

test("renews provider-disabled or expired backend subscriptions", () => {
  assert.equal(backendStatusRequiresBrowserSubscriptionRenewal("disabled"), true);
  assert.equal(backendStatusRequiresBrowserSubscriptionRenewal("expired"), true);
  assert.equal(backendStatusRequiresBrowserSubscriptionRenewal("active"), false);
  assert.equal(backendStatusRequiresBrowserSubscriptionRenewal("stale"), false);
});
