type RumApi = {
  getInternalContext?(): { session_id?: unknown } | undefined;
};

const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Return an opaque RUM correlation tag for the shell's first-party GraphQL lane. */
export function graphqlRumBaggage(endpoint: string, target: string): string | undefined {
  if (target !== "platform-graphql" || typeof window === "undefined" || !window.location) {
    return undefined;
  }
  try {
    const url = new URL(endpoint);
    if (url.origin !== window.location.origin.replace(/^https:/, "wss:")
      || url.protocol !== "wss:" || url.pathname !== "/graphql") {
      return undefined;
    }
    const rumWindow = window as Window & { openobserveRum?: RumApi; OO_RUM?: RumApi };
    const rum = rumWindow.openobserveRum ?? rumWindow.OO_RUM;
    const id = rum?.getInternalContext?.()?.session_id;
    return typeof id === "string" && id.length === 36 && sessionId.test(id)
      ? `suncoast.rum_session_id=${id.toLowerCase()}`
      : undefined;
  } catch {
    // Optional telemetry must never interrupt an authenticated connection.
    return undefined;
  }
}
