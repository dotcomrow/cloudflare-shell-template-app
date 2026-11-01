export const FOREGROUND_NOTIFICATION_ACK_TIMEOUT_MS = 1000;
export const MAX_FOREGROUND_NOTIFICATION_CLIENTS = 3;

function clientPriority(client) {
  if (client?.focused === true) return 0;
  return client?.visibilityState === "visible" ? 1 : 2;
}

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
    .filter((client) => client?.visibilityState === "visible")
    .sort((left, right) => clientPriority(left) - clientPriority(right))
    .slice(0, options.maximumClients ?? MAX_FOREGROUND_NOTIFICATION_CLIENTS);

  for (const client of candidates) {
    if (await waitForClientAcknowledgement(client, message, options)) return true;
  }
  return false;
}
