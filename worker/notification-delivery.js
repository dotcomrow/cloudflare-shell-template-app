export const FOREGROUND_NOTIFICATION_ACK_TIMEOUT_MS = 1000;
export const MAX_FOREGROUND_NOTIFICATION_CLIENTS = 3;

function waitForClientAcknowledgement(client, message, options = {}) {
  const MessageChannelConstructor = options.MessageChannelConstructor ?? globalThis.MessageChannel;
  const timeoutMs = options.timeoutMs ?? FOREGROUND_NOTIFICATION_ACK_TIMEOUT_MS;
  if (typeof MessageChannelConstructor !== "function") return Promise.resolve(false);

  return new Promise((resolve) => {
    const channel = new MessageChannelConstructor();
    let settled = false;
    const finish = (handled) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      channel.port1.close();
      resolve(handled);
    };
    const timeout = setTimeout(() => finish(false), timeoutMs);

    channel.port1.onmessage = (event) => {
      finish(event?.data?.handled === true);
    };
    channel.port1.start?.();

    try {
      client.postMessage(message, [channel.port2]);
    } catch {
      finish(false);
    }
  });
}

export async function deliverNotificationToVisibleClient(clients, message, options = {}) {
  const candidates = Array.from(clients ?? [])
    .filter((client) => client?.visibilityState === "visible" && client?.focused === true)
    .slice(0, options.maximumClients ?? MAX_FOREGROUND_NOTIFICATION_CLIENTS);

  for (const client of candidates) {
    if (await waitForClientAcknowledgement(client, message, options)) return true;
  }
  return false;
}


/** @param {unknown} value @param {string} origin @param {unknown} navigationKind */
export function resolveNotificationNavigation(value, origin, navigationKind) {
  try {
    const url = new URL(typeof value === "string" ? value : "/", origin);
    if (url.origin === origin) return url.href;
    if (navigationKind !== "community.activity" || url.protocol !== "https:" || url.username || url.password || url.hash) return null;
    if (url.origin === "https://discourse.teleport.app.suncoast.systems") {
      return /^\/t\/discussion\/[1-9][0-9]{0,11}\/[1-9][0-9]{0,11}$/.test(url.pathname) && !url.search ? url.href : null;
    }
    if (!["https://www.suncoast.systems", "https://www-preview.suncoast.systems"].includes(url.origin) || url.pathname !== "/community") return null;
    const params = [...url.searchParams];
    if (params.length !== 2 || !params.every(([key, id]) => (key === "topic" || key === "post") && /^[1-9][0-9]{0,11}$/.test(id))) return null;
    return url.searchParams.has("topic") && url.searchParams.has("post") ? url.href : null;
  } catch {
    return null;
  }
}
