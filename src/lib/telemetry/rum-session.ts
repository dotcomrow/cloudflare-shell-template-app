type RumApi = {
  getInternalContext?(): {
    application_id?: string;
    session_id?: unknown;
    view?: { id?: string };
  } | undefined;
  getInitConfiguration?(): { service?: string; env?: string; trackResources?: boolean } | undefined;
};

const sessionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const traceId = /^(?!0{32}$)[0-9a-f]{32}$/;

function getRumApi(): RumApi | undefined {
  const rumWindow = window as Window & { openobserveRum?: RumApi; OO_RUM?: RumApi };
  return rumWindow.openobserveRum ?? rumWindow.OO_RUM;
}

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
    const id = getRumApi()?.getInternalContext?.()?.session_id;
    return typeof id === "string" && id.length === 36 && sessionId.test(id)
      ? `suncoast.rum_session_id=${id.toLowerCase()}`
      : undefined;
  } catch {
    // Optional telemetry must never interrupt an authenticated connection.
    return undefined;
  }
}

/** Link a traced GraphQL WebSocket request to the active SDK session in OpenObserve. */
export function recordGraphqlRumTrace(
  endpoint: string,
  target: string,
  acceptedTraceId: unknown,
  acceptedSessionId: unknown,
  durationMs: number,
): void {
  if (typeof acceptedTraceId !== "string" || !traceId.test(acceptedTraceId)
    || typeof acceptedSessionId !== "string"
    || graphqlRumBaggage(endpoint, target) !== `suncoast.rum_session_id=${acceptedSessionId}`) return;
  try {
    const rum = getRumApi();
    const context = rum?.getInternalContext?.();
    const config = rum?.getInitConfiguration?.();
    if (!context?.application_id || !context.view?.id || !config || config.trackResources === false) return;
    const event = {
      date: Date.now(),
      type: "resource",
      source: "browser",
      service: config.service,
      env: config.env,
      application: { id: context.application_id },
      session: { id: acceptedSessionId, type: "user" },
      view: { id: context.view.id, url: `${window.location.origin}/` },
      _o2: { trace_id: acceptedTraceId },
      resource: {
        id: acceptedTraceId,
        type: "other",
        url: `${window.location.origin}/graphql`,
        duration: Math.round(Math.max(0, durationMs) * 1e6),
      },
    };
    void Promise.resolve(window.fetch("/api/log/events/v1/rum", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: `${JSON.stringify(event)}\n`,
      redirect: "error",
      keepalive: true,
    })).catch(() => undefined);
  } catch {
    // Correlation telemetry must never interrupt GraphQL delivery.
  }
}
