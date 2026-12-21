const FLUTTER_PATH = "/flutter/";

function flutterCsp(app: URL, gateway: URL): string {
  return [
    "default-src 'none'",
    "base-uri 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' https://fonts.gstatic.com",
    `connect-src 'self' ${gateway.origin} wss://${app.host} https://fonts.gstatic.com`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "require-trusted-types-for 'script'",
    "trusted-types flutter-js",
  ].join("; ");
}

export async function serveFlutterWeb(
  request: Request,
  assets: { fetch(request: Request): Promise<Response> },
  appOrigin: string | undefined,
  gatewayOrigin: string | undefined,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!appOrigin || (url.pathname !== "/flutter" && !url.pathname.startsWith(FLUTTER_PATH))) {
    return null;
  }
  const app = URL.parse(appOrigin);
  const gateway = gatewayOrigin ? URL.parse(gatewayOrigin) : null;
  if (app?.protocol !== "https:" || gateway?.protocol !== "https:") {
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  if (url.origin !== app.origin) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  if (url.pathname === "/flutter") {
    return new Response(null, {
      status: 308,
      headers: {
        Location: FLUTTER_PATH + url.search,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  }

  // The query may contain a one-time login code; it does not identify an asset.
  url.search = "";
  const response = await assets.fetch(new Request(url, { method: request.method }));
  const headers = new Headers(response.headers);
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Robots-Tag", "noindex");
  if (headers.get("content-type")?.includes("text/html") || url.pathname === FLUTTER_PATH) {
    headers.set("Content-Security-Policy", flutterCsp(app, gateway));
    headers.set("Cache-Control", "no-store");
  } else {
    headers.set("Cache-Control", "no-cache");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
