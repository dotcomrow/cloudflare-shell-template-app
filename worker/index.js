import { deliverNotificationToVisibleClient, resolveNotificationNavigation } from "./notification-delivery.js";
import { cachedNotificationAssetDataUrl } from "./notification-assets.js";
import { removeCachedBrowserSubscriptionResponses } from "./browser-subscription-cache.js";

const SUNCOAST_SYNC_DATABASE = "suncoast-shell-sync-v1";
const SUNCOAST_SYNC_STORE = "operations";
const SUNCOAST_SYNC_TAG_PREFIX = "suncoast-shell-sync:";
const SUNCOAST_SYNC_FLUSH_MESSAGE = "suncoast-shell-sync:flush";
const SUNCOAST_SYNC_LEASE_MS = 45000;
const SUNCOAST_SYNC_MAX_RESULT_BYTES = 64 * 1024;
const SUNCOAST_UPDATE_CONTROL_CACHE = "suncoast-shell-update-control-v1";
const SUNCOAST_UPDATE_CONTROL_MARKER = "/__suncoast/update-lifecycle-v1";
const SUNCOAST_NOTIFICATION_MESSAGE = "suncoast-shell:notification-received";
const SUNCOAST_NOTIFICATION_INTERACTION_MESSAGE = "suncoast-shell:notification-interaction";
const SUNCOAST_BROWSER_SUBSCRIPTION_CHANGED_MESSAGE = "suncoast-shell:browser-subscription-changed";
const SUNCOAST_MAX_NOTIFICATION_ACTIONS = 3;
const SUNCOAST_DEFAULT_NOTIFICATION_ICON = "/api/cms/icon?kind=icon-192";
const SUNCOAST_DEFAULT_NOTIFICATION_BADGE = "/api/cms/icon?kind=icon-32";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SUNCOAST_UPDATE_CONTROL_CACHE);
      const enabled = await cache.match(SUNCOAST_UPDATE_CONTROL_MARKER);
      if (!enabled) {
        await self.skipWaiting();
      }
    } catch {
      // Preserve the current automatic lifecycle if bootstrap storage is unavailable.
      await self.skipWaiting();
    }
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(removeCachedBrowserSubscriptionResponses(caches, self.location.origin).catch(() => {
    // Cache storage can be unavailable. The network-only route still takes effect.
  }));
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SUNCOAST_UPDATE_CONTROL_CACHE);
      await cache.put(SUNCOAST_UPDATE_CONTROL_MARKER, new Response("enabled", {
        headers: { "cache-control": "no-store", "content-type": "text/plain" },
      }));
    } catch {
      // Marker persistence must never prevent the worker from activating.
    }
  })());
});

self.addEventListener("push", (event) => {
  const payload = readPushPayload(event);
  const options = objectValue(payload.options);
  const data = mergeObjects(payload.data, options.data);
  data.notification_request_id = textValue(payload.notification_request_id) || textValue(payload.id);
  data.source = textValue(payload.type) || "platform_notification";
  const title = textValue(payload.title) || textValue(payload.subject) || "Platform update";
  const body = textValue(payload.body) || textValue(payload.text) || "A platform operation has an update.";
  const url = notificationNavigation(textValue(payload.url) || textValue(options.url) || textValue(data.url) || "/", data.navigation_kind);
  const actions = notificationActions(payload.actions || options.actions || data.actions, data.navigation_kind);
  const imageUrl = textValue(options.image) || textValue(payload.image) || textValue(data.image_url);
  const configuredIconUrl = textValue(options.icon) || textValue(payload.icon);
  const configuredBadgeUrl = textValue(options.badge) || textValue(payload.badge);
  const notification = {
    id: textValue(data.notification_request_id) || undefined,
    source: textValue(data.source) || "platform_notification",
    title,
    body,
    url,
    iconUrl: configuredIconUrl || SUNCOAST_DEFAULT_NOTIFICATION_ICON,
    badgeUrl: configuredBadgeUrl || SUNCOAST_DEFAULT_NOTIFICATION_BADGE,
    imageUrl: imageUrl || undefined,
    imageAlt: textValue(options.imageAlt) || textValue(payload.image_alt) || "",
    tag: textValue(options.tag) || textValue(payload.tag) || textValue(data.tag) || textValue(data.notification_request_id) || textValue(payload.correlation_id) || undefined,
    tone: notificationTone(payload.tone || data.tone),
    actions,
    data,
    receivedAt: new Date().toISOString(),
  };

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const handledInForeground = await deliverNotificationToVisibleClient(windowClients, {
      type: SUNCOAST_NOTIFICATION_MESSAGE,
      notification,
    });
    if (handledInForeground) return;
    const runtimeMaximum = typeof Notification !== "undefined" && Number.isFinite(Notification.maxActions)
      ? Math.max(0, Math.floor(Notification.maxActions))
      : SUNCOAST_MAX_NOTIFICATION_ACTIONS;
    const nativeActions = actions.slice(0, Math.min(SUNCOAST_MAX_NOTIFICATION_ACTIONS, runtimeMaximum));
    const [nativeIconUrl, nativeBadgeUrl] = await Promise.all([
      configuredIconUrl
        ? Promise.resolve(configuredIconUrl)
        : cachedNotificationAssetDataUrl(SUNCOAST_DEFAULT_NOTIFICATION_ICON),
      configuredBadgeUrl
        ? Promise.resolve(configuredBadgeUrl)
        : cachedNotificationAssetDataUrl(SUNCOAST_DEFAULT_NOTIFICATION_BADGE),
    ]);
    await self.registration.showNotification(title, {
      body,
      tag: notification.tag,
      renotify: booleanValue(options.renotify, booleanValue(payload.renotify, true)),
      requireInteraction: booleanValue(options.requireInteraction, false),
      silent: booleanValue(options.silent, false),
      icon: nativeIconUrl,
      badge: nativeBadgeUrl,
      image: notification.imageUrl,
      actions: nativeActions.map((action) => ({
        action: action.id,
        title: action.label,
        ...(action.iconUrl ? { icon: action.iconUrl } : {}),
      })),
      data: mergeObjects(data, { url, notification, actions }),
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = objectValue(event.notification.data);
  const notification = objectValue(data.notification);
  const actions = notificationActions(data.actions || notification.actions, data.navigation_kind);
  const selectedAction = actions.find((candidate) => candidate.id === event.action);
  const targetUrl = notificationNavigation(selectedAction?.url || textValue(data.url) || textValue(notification.url) || "/", data.navigation_kind);
  const interaction = {
    notification: Object.keys(notification).length > 0 ? notification : mergeObjects(data, { url: targetUrl }),
    kind: event.action ? "action" : "body",
    ...(event.action ? { actionId: event.action } : {}),
    targetUrl,
    occurredAt: new Date().toISOString(),
  };

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      if (new URL(targetUrl).origin !== self.location.origin) return self.clients.openWindow(targetUrl);
      const sameOriginClient = clients.find((client) => {
        try {
          return new URL(client.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });
      if (sameOriginClient) {
        return sameOriginClient.focus().then((client) => {
          client.postMessage({
            type: SUNCOAST_NOTIFICATION_INTERACTION_MESSAGE,
            interaction,
          });
          if (typeof client.navigate === "function" && client.url !== targetUrl) return client.navigate(targetUrl);
          return undefined;
        });
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        client.postMessage({ type: SUNCOAST_BROWSER_SUBSCRIPTION_CHANGED_MESSAGE });
      }
    }),
  );
});

self.addEventListener("sync", (event) => {
  if (!event.tag || !event.tag.startsWith(SUNCOAST_SYNC_TAG_PREFIX)) {
    return;
  }
  const scopeKey = event.tag.slice(SUNCOAST_SYNC_TAG_PREFIX.length);
  event.waitUntil(runShellSynchronization(scopeKey));
});

async function runShellSynchronization(scopeKey) {
  await notifySyncClients(scopeKey);
  while (true) {
    const record = await claimShellHttpSyncOperation(scopeKey);
    if (!record) {
      if (await hasDeferredShellHttpSyncOperation(scopeKey)) {
        throw new Error("A background synchronization operation is waiting for its retry window.");
      }
      return;
    }
    const result = record.operation.expiresAt && Date.parse(record.operation.expiresAt) <= Date.now()
      ? {
          ok: false,
          error: { code: "TIMEOUT", message: "Queued operation expired before execution.", retryable: false },
        }
      : await executeShellHttpSyncOperation(record);
    const receipt = await completeShellHttpSyncOperation(record, result);
    if (!receipt) {
      return;
    }
    await notifySyncClients(scopeKey, receipt);
    if (receipt.state === "queued") {
      throw new Error("A transient synchronization failure requires a browser-managed background retry.");
    }
  }
}

async function notifySyncClients(scopeKey, receipt) {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({
      type: SUNCOAST_SYNC_FLUSH_MESSAGE,
      scopeKey,
      receipt: receipt || null,
    });
  }
}

function openSyncDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SUNCOAST_SYNC_DATABASE, 1);
    request.addEventListener("upgradeneeded", () => {
      const database = request.result;
      const store = database.objectStoreNames.contains(SUNCOAST_SYNC_STORE)
        ? request.transaction && request.transaction.objectStore(SUNCOAST_SYNC_STORE)
        : database.createObjectStore(SUNCOAST_SYNC_STORE, { keyPath: "receipt.operationId" });
      if (!store) {
        return;
      }
      if (!store.indexNames.contains("scopeKey")) {
        store.createIndex("scopeKey", "scopeKey", { unique: false });
      }
      if (!store.indexNames.contains("scopeDeduplication")) {
        store.createIndex("scopeDeduplication", "scopeDeduplication", { unique: false });
      }
    });
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error || new Error("Unable to open the sync queue.")), { once: true });
  });
}

function idbRequest(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error || new Error("Sync queue request failed.")), { once: true });
  });
}

function idbTransaction(transaction) {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve(), { once: true });
    transaction.addEventListener("abort", () => reject(transaction.error || new Error("Sync queue transaction aborted.")), { once: true });
    transaction.addEventListener("error", () => reject(transaction.error || new Error("Sync queue transaction failed.")), { once: true });
  });
}

function backgroundCapable(record, scopeKey) {
  const operation = objectValue(record.operation);
  const execution = objectValue(operation.execution);
  const request = objectValue(execution.request);
  const receipt = objectValue(record.receipt);
  const method = textValue(request.method).toUpperCase() || "GET";
  const safeMethod = operation.safety === "read"
    ? method === "GET" || method === "HEAD"
    : operation.safety === "idempotent-write"
      && method !== "GET"
      && method !== "HEAD"
      && Boolean(textValue(operation.idempotencyKey));
  return record.scopeKey === scopeKey
    && receipt.state === "queued"
    && operation.requiresForeground !== true
    && operation.safety !== "destructive"
    && execution.kind === "http"
    && request.target === "shell"
    && safeMethod;
}

function backgroundEligible(record, scopeKey, now) {
  const operation = objectValue(record.operation);
  const receipt = objectValue(record.receipt);
  return backgroundCapable(record, scopeKey)
    && (!operation.notBefore || Date.parse(operation.notBefore) <= now)
    && (!receipt.nextAttemptAt || Date.parse(receipt.nextAttemptAt) <= now)
    && (!record.leaseExpiresAt || Date.parse(record.leaseExpiresAt) <= now);
}

async function hasDeferredShellHttpSyncOperation(scopeKey) {
  const database = await openSyncDatabase();
  const transaction = database.transaction(SUNCOAST_SYNC_STORE, "readonly");
  const records = await idbRequest(transaction.objectStore(SUNCOAST_SYNC_STORE).getAll());
  await idbTransaction(transaction);
  database.close();
  return records.some((record) => backgroundCapable(record, scopeKey));
}

async function claimShellHttpSyncOperation(scopeKey) {
  const database = await openSyncDatabase();
  const transaction = database.transaction(SUNCOAST_SYNC_STORE, "readwrite");
  const store = transaction.objectStore(SUNCOAST_SYNC_STORE);
  const records = await idbRequest(store.getAll());
  const now = Date.now();
  const record = records
    .filter((candidate) => backgroundEligible(candidate, scopeKey, now))
    .sort((left, right) => String(left.receipt.submittedAt).localeCompare(String(right.receipt.submittedAt)))[0];
  if (!record) {
    await idbTransaction(transaction);
    database.close();
    return null;
  }
  const timestamp = new Date(now).toISOString();
  record.leaseOwner = `service-worker-${now}-${Math.random().toString(16).slice(2)}`;
  record.leaseExpiresAt = new Date(now + SUNCOAST_SYNC_LEASE_MS).toISOString();
  record.receipt = mergeObjects(record.receipt, {
    state: "running",
    attemptCount: Number(record.receipt.attemptCount || 0) + 1,
    startedAt: timestamp,
    updatedAt: timestamp,
  });
  delete record.receipt.nextAttemptAt;
  delete record.receipt.error;
  store.put(record);
  await idbTransaction(transaction);
  database.close();
  await notifySyncClients(scopeKey, record.receipt);
  return record;
}

function appendRequestQuery(url, query) {
  const record = objectValue(query);
  for (const key of Object.keys(record)) {
    const value = record[key];
    if (value !== null && value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }
}

function retryableStatus(status) {
  return status === 408 || status === 429 || status >= 500;
}

function responseErrorCode(status) {
  if (status === 401) return "AUTHENTICATION_REQUIRED";
  if (status === 403) return "AUTHORIZATION_DENIED";
  if (status === 409) return "CONFLICT";
  if (status === 429) return "RATE_LIMITED";
  return "SERVICE_UNAVAILABLE";
}

async function executeShellHttpSyncOperation(record) {
  const operation = record.operation;
  const request = operation.execution.request;
  try {
    const url = new URL(request.path, self.location.origin);
    if (url.origin !== self.location.origin || !url.pathname.startsWith("/api/")) {
      return {
        ok: false,
        error: { code: "AUTHORIZATION_DENIED", message: "Background replay is limited to same-origin shell API routes.", retryable: false },
      };
    }
    appendRequestQuery(url, request.query);
    const headers = new Headers(request.headers || {});
    for (const name of Array.from(headers.keys())) {
      if (/authorization|cookie|token|api[-_]?key|secret/i.test(name)) {
        headers.delete(name);
      }
    }
    if (operation.idempotencyKey) {
      headers.set("idempotency-key", operation.idempotencyKey);
    }
    let body;
    if (request.body !== undefined && request.method !== "GET" && request.method !== "HEAD") {
      if (typeof request.body === "string") {
        body = request.body;
      } else {
        if (!headers.has("content-type")) headers.set("content-type", "application/json");
        body = JSON.stringify(request.body);
      }
    }
    const response = await fetch(url.toString(), {
      method: request.method || "GET",
      headers,
      body,
      credentials: "include",
      cache: request.cacheMode === "default" || !request.cacheMode ? "default" : "no-store",
    });
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        error: {
          code: responseErrorCode(response.status),
          message: `Shell API returned ${response.status}.`,
          retryable: retryableStatus(response.status),
          details: { status: response.status },
        },
      };
    }
    return { ok: true, value: { status: response.status, data, receivedAt: new Date().toISOString() } };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: "NETWORK_UNAVAILABLE",
        message: error instanceof Error ? error.message : String(error),
        retryable: true,
      },
    };
  }
}

function syncRetryPolicy(operation) {
  const configured = objectValue(operation.retry);
  return {
    maxAttempts: boundedInteger(configured.maxAttempts, 5, 1, 20),
    initialDelayMs: boundedInteger(configured.initialDelayMs, 1000, 100, 60000),
    maxDelayMs: boundedInteger(configured.maxDelayMs, 60000, 1000, 86400000),
    backoffMultiplier: typeof configured.backoffMultiplier === "number"
      ? Math.min(10, Math.max(1, configured.backoffMultiplier))
      : 2,
    retryableCodes: Array.isArray(configured.retryableCodes)
      ? configured.retryableCodes
      : ["NETWORK_UNAVAILABLE", "RATE_LIMITED", "SERVICE_UNAVAILABLE", "TIMEOUT"],
  };
}

function boundedInteger(value, fallback, minimum, maximum) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(maximum, Math.max(minimum, Math.floor(value)))
    : fallback;
}

function workerRetryDelay(operation, attemptCount) {
  const policy = syncRetryPolicy(operation);
  return Math.min(
    policy.maxDelayMs,
    Math.round(policy.initialDelayMs * policy.backoffMultiplier ** Math.max(0, attemptCount - 1)),
  );
}

function boundedWorkerResult(value) {
  const serialized = JSON.stringify(value);
  if (new TextEncoder().encode(serialized).byteLength <= SUNCOAST_SYNC_MAX_RESULT_BYTES) {
    return value;
  }
  return { truncated: true, maximumBytes: SUNCOAST_SYNC_MAX_RESULT_BYTES };
}

async function completeShellHttpSyncOperation(record, result) {
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  const leaseOwner = record.leaseOwner;
  delete record.leaseOwner;
  delete record.leaseExpiresAt;
  if (result.ok) {
    record.receipt = mergeObjects(record.receipt, {
      state: "succeeded",
      updatedAt: timestamp,
      completedAt: timestamp,
      result: boundedWorkerResult(result.value),
    });
    delete record.receipt.error;
    delete record.receipt.nextAttemptAt;
  } else {
    const policy = syncRetryPolicy(record.operation);
    const canRetry = result.error.retryable === true
      && policy.retryableCodes.includes(result.error.code)
      && record.receipt.attemptCount < policy.maxAttempts
      && (!record.operation.expiresAt || Date.parse(record.operation.expiresAt) > now);
    record.receipt = mergeObjects(record.receipt, {
      state: result.error.code === "CONFLICT" ? "conflict" : canRetry ? "queued" : "failed",
      updatedAt: timestamp,
      error: result.error,
    });
    if (canRetry) {
      record.receipt.nextAttemptAt = new Date(now + workerRetryDelay(record.operation, record.receipt.attemptCount)).toISOString();
      delete record.receipt.completedAt;
    } else {
      record.receipt.completedAt = timestamp;
      delete record.receipt.nextAttemptAt;
    }
  }
  const database = await openSyncDatabase();
  const transaction = database.transaction(SUNCOAST_SYNC_STORE, "readwrite");
  const store = transaction.objectStore(SUNCOAST_SYNC_STORE);
  const current = await idbRequest(store.get(record.receipt.operationId));
  if (!current || current.scopeKey !== record.scopeKey || current.leaseOwner !== leaseOwner) {
    await idbTransaction(transaction);
    database.close();
    return null;
  }
  store.put(record);
  await idbTransaction(transaction);
  database.close();
  return record.receipt;
}

function readPushPayload(event) {
  if (!event.data) {
    return {};
  }
  try {
    const parsed = event.data.json();
    return objectValue(parsed);
  } catch {
    return {
      body: event.data.text(),
    };
  }
}

function objectValue(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function mergeObjects() {
  const output = {};
  for (let valueIndex = 0; valueIndex < arguments.length; valueIndex += 1) {
    const record = objectValue(arguments[valueIndex]);
    const keys = Object.keys(record);
    for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
      const key = keys[keyIndex];
      output[key] = record[key];
    }
  }
  return output;
}

function textValue(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function booleanValue(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

function notificationNavigation(value, navigationKind) {
  return resolveNotificationNavigation(value, self.location.origin, navigationKind) ?? `${self.location.origin}/`;
}

function notificationTone(value) {
  const tone = textValue(value);
  return tone === "success" || tone === "warning" || tone === "error" || tone === "info" || tone === "neutral"
    ? tone
    : "info";
}

function notificationActions(value, navigationKind) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const actions = [];
  for (const candidate of value) {
    if (actions.length >= SUNCOAST_MAX_NOTIFICATION_ACTIONS) break;
    const action = objectValue(candidate);
    const id = textValue(action.id) || textValue(action.action);
    const label = textValue(action.label) || textValue(action.title);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id) || !label || seen.has(id)) continue;
    seen.add(id);
    actions.push({
      id,
      label: label.slice(0, 80),
      ...(textValue(action.url) || textValue(action.navigate) ? { url: notificationNavigation(textValue(action.url) || textValue(action.navigate), navigationKind) } : {}),
      ...(textValue(action.iconUrl) || textValue(action.icon) ? { iconUrl: textValue(action.iconUrl) || textValue(action.icon) } : {}),
    });
  }
  return actions;
}
