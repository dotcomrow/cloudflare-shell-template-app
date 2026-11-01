import assert from "node:assert/strict";
import test from "node:test";
import {
  BROWSER_SUBSCRIPTION_RETRY_AFTER_MAX_MS,
  BROWSER_SUBSCRIPTION_RETRY_MAX_MS,
  browserSubscriptionRetryDelayMs,
  parseRetryAfterMs,
  shouldAttemptBrowserSubscriptionKeepAlive,
} from "./browserNotificationRetry";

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
