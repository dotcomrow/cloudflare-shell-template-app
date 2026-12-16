import assert from "node:assert/strict";
import test from "node:test";
import { deliverNotificationToVisibleClient, resolveNotificationNavigation } from "./notification-delivery.js";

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


test("Community notification navigation only accepts the published discussion destinations", () => {
  const origin = "https://internal.suncoast.systems";
  const preview = "https://www-preview.suncoast.systems/community?topic=8&post=15";
  const production = "https://www.suncoast.systems/community?topic=9&post=16";
  const staff = "https://discourse.teleport.app.suncoast.systems/t/discussion/8/2";
  for (const target of [preview, production, staff]) {
    assert.equal(resolveNotificationNavigation(target, origin, "community.activity"), target);
    assert.equal(resolveNotificationNavigation(target, origin, undefined), null);
  }
  for (const target of [
    "https://outside.example/community?topic=8&post=15",
    "https://www.suncoast.systems/api/redirect?topic=8&post=15",
    "https://www.suncoast.systems/community?topic=8&post=15&return=https://outside.example",
    "https://www.suncoast.systems/community?topic=8&topic=9",
    "https://user@www.suncoast.systems/community?topic=8&post=15",
  ]) {
    assert.equal(resolveNotificationNavigation(target, origin, "community.activity"), null);
  }
  assert.equal(resolveNotificationNavigation("/profile", origin, undefined), origin + "/profile");
});
