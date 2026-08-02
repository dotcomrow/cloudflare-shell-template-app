self.addEventListener("push", (event) => {
  const payload = readPushPayload(event);
  const title = textValue(payload.title) || textValue(payload.subject) || "Suncoast Systems";
  const body = textValue(payload.body) || textValue(payload.text) || "A platform notification is available.";
  const data = objectValue(payload.data);
  const url = textValue(payload.url) || textValue(data.url) || "/";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: textValue(payload.tag) || textValue(data.tag) || textValue(payload.correlation_id) || undefined,
      renotify: Boolean(payload.renotify),
      icon: textValue(payload.icon) || "/pulse-logo-192.png",
      badge: textValue(payload.badge) || "/favicon-32x32.png",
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
        return sameOriginClient.focus();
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
