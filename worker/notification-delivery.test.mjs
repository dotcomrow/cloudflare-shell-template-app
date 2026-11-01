import assert from "node:assert/strict";
import test from "node:test";
import { deliverNotificationToVisibleClient } from "./notification-delivery.js";

const message = {
  type: "suncoast-shell:notification-received",
  notification: { id: "request-id", title: "Test notification" },
};

function client({ focused = true, visibilityState = "visible", response, throws = false } = {}) {
  const received = [];
  return {
    focused,
    visibilityState,
    received,
    postMessage(value, ports) {
      if (throws) throw new Error("client disappeared");
      received.push(value);
      if (response !== undefined) ports[0].postMessage({ handled: response });
    },
  };
}

test("accepts an acknowledgement from the focused visible client", async () => {
  const focused = client({ focused: true, response: true });
  const other = client({ focused: false, response: true });

  assert.equal(await deliverNotificationToVisibleClient([other, focused], message, { timeoutMs: 50 }), true);
  assert.equal(focused.received.length, 1);
  assert.equal(other.received.length, 0);
});

test("falls back when the focused visible client has no notification listener", async () => {
  const stale = client();

  assert.equal(await deliverNotificationToVisibleClient([stale], message, { timeoutMs: 50 }), false);
  assert.equal(stale.received.length, 1);
});

test("tries another focused visible client when the first client does not acknowledge", async () => {
  const stale = client({ focused: true });
  const ready = client({ response: true });

  assert.equal(await deliverNotificationToVisibleClient([stale, ready], message, { timeoutMs: 50 }), true);
  assert.equal(stale.received.length, 1);
  assert.equal(ready.received.length, 1);
});

test("falls back when a client rejects or disappears during delivery", async () => {
  const rejected = client({ response: false });
  const disappeared = client({ throws: true });

  assert.equal(await deliverNotificationToVisibleClient([rejected, disappeared], message, { timeoutMs: 50 }), false);
});

test("ignores hidden and unfocused clients and limits foreground delivery attempts", async () => {
  const hidden = client({ visibilityState: "hidden", response: true });
  const unfocused = client({ focused: false, response: true });
  const visible = [client(), client(), client()];

  assert.equal(await deliverNotificationToVisibleClient([hidden, unfocused, ...visible], message, {
    maximumClients: 2,
    timeoutMs: 50,
  }), false);
  assert.equal(hidden.received.length, 0);
  assert.equal(unfocused.received.length, 0);
  assert.deepEqual(visible.map((candidate) => candidate.received.length), [1, 1, 0]);
});
