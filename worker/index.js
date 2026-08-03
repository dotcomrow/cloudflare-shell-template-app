self.addEventListener("push", (event) => {
  const payload = readPushPayload(event);
  const options = objectValue(payload.options);
  const data = {
    ...objectValue(payload.data),
    ...objectValue(options.data),
    notification_request_id: textValue(payload.notification_request_id) || textValue(payload.id),
    source: textValue(payload.type) || "platform_notification",
  };
  const title = textValue(payload.title) || textValue(payload.subject) || "Platform update";
  const body = textValue(payload.body) || textValue(payload.text) || "A platform operation has an update.";
  const url = textValue(payload.url) || textValue(data.url) || "/";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag:
        textValue(options.tag) ||
        textValue(payload.tag) ||
        textValue(data.tag) ||
        textValue(data.notification_request_id) ||
        textValue(payload.correlation_id) ||
        undefined,
      renotify: booleanValue(options.renotify, booleanValue(payload.renotify, true)),
      requireInteraction: booleanValue(options.requireInteraction, false),
      silent: booleanValue(options.silent, false),
      icon: textValue(options.icon) || textValue(payload.icon) || "/pulse-logo-192.png",
      badge: textValue(options.badge) || textValue(payload.badge) || "/favicon-32x32.png",
      image: textValue(options.image) || textValue(payload.image) || undefined,
      data: {
        ...data,
        url,
      },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = objectValue(event.notification.data);
  const targetUrl = new URL(textValue(data.url) || "/", self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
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
            type: "platform_notification_click",
            notification: data,
            target_url: targetUrl,
          });
        });
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});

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

function textValue(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function booleanValue(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}
