const sdkUrl = "https://cdn.channel.io/plugin/ch-plugin-web.js";
const pluginKeyPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function websiteOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.port && url.origin === value
        && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname)) return value;
  } catch {
    return null;
  }
  return null;
}

export default {
  fetch(request, env) {
    const origin = websiteOrigin(env.WEBSITE_ORIGIN);
    const pluginKey = env.CHANNEL_TALK_PLUGIN_KEY;
    if (new URL(request.url).pathname !== "/" || !origin || !pluginKeyPattern.test(pluginKey)
        || (request.method !== "GET" && request.method !== "HEAD")) {
      return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    }

    const nonce = crypto.randomUUID().replaceAll("-", "");
    const csp = [
      "default-src 'none'",
      `script-src 'nonce-${nonce}' https://cdn.channel.io https://*.sentry-cdn.com`,
      "connect-src https://*.channel.io https://*.channel.app https://*.sentry.io wss://*.channel.io wss://*.front-ws.channel.io",
      "style-src 'unsafe-inline' https://*.channel.io",
      "img-src https://*.channel.io https://*.cdninstagram.com data: blob:",
      "font-src https://*.channel.io data:",
      "media-src https://*.channel.io blob:",
      "frame-src 'self' https://*.channel.io https://*.channel.app",
      `frame-ancestors ${origin}`,
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; ");
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Support chat</title>
<style>body{margin:0;font:1rem system-ui}p{padding:1rem}</style></head>
<body><p role="status" id="status">Opening support chat…</p>
<script nonce="${nonce}">
(() => {
  if (window.parent === window) return;
  const origin = ${JSON.stringify(origin)};
  const status = document.getElementById("status");
  const failure = () => { status.textContent = "Chat is unavailable. Please use the contact form."; };
  const timeout = window.setTimeout(failure, 15000);
  const channel = function () { channel.c(arguments); };
  channel.q = [];
  channel.c = (args) => channel.q.push(args);
  window.ChannelIO = channel;
  channel("onHideMessenger", () => window.parent.postMessage("channel-talk:closed", origin));
  window.addEventListener("message", (event) => {
    if (event.origin === origin && event.source === window.parent && event.data === "channel-talk:open") {
      window.ChannelIO("showMessenger");
    }
  });
  channel("boot", { pluginKey: ${JSON.stringify(pluginKey)},
    trackDefaultEvent: false, trackUtmSource: false, hidePopup: true }, (error) => {
    window.clearTimeout(timeout);
    if (error) { failure(); return; }
    status.hidden = true;
    window.requestAnimationFrame(() => window.ChannelIO("showMessenger"));
  });
  const script = document.createElement("script");
  script.src = ${JSON.stringify(sdkUrl)};
  script.async = true;
  script.addEventListener("error", () => { window.clearTimeout(timeout); failure(); });
  document.body.append(script);
})();
</script></body></html>`;
    return new Response(request.method === "HEAD" ? null : html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": csp,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
  },
};
