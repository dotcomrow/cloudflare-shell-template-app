const HOST_AUTHORITY = /^[a-z0-9.-]+(?::[0-9]+)?$/i;
const APPLICATION_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function response(status: number, apps: string[] = []): Response {
  return Response.json({ webcredentials: { apps } }, { status, headers: HEADERS });
}

export async function serveAppleAssociation(
  request: Request,
  loadConfiguration: (hostname: string) => Promise<{ contentJson: unknown } | null>,
): Promise<Response> {
  try {
    // A standalone Next request may have a local URL. Only use the request
    // authority, never forwarded host headers or query parameters.
    const authority = request.headers.get("host") ?? new URL(request.url).host;
    if (!HOST_AUTHORITY.test(authority)) return response(400);
    const { hostname } = new URL(`https://${authority}`);
    const configuration = await loadConfiguration(hostname);
    if (!configuration) return response(404);
    const data = configuration.contentJson;
    const apps = data && typeof data === "object" && "apps" in data ? data.apps : null;
    if (!Array.isArray(apps) || apps.length === 0 || apps.length > 50) return response(503);
    const identifiers = new Set<string>();
    for (const app of apps) {
      if (typeof app !== "string" || app.length > 255 || !APPLICATION_ID.test(app)) return response(503);
      identifiers.add(app);
    }
    return response(200, [...identifiers]);
  } catch {
    return response(503);
  }
}
