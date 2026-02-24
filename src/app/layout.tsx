import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";

export const metadata: Metadata = {
  title: "Suncoast Home",
  description: "CMS-driven app shell that renders Directus HTML through GraphQL.",
  generator: "Next.js",
  manifest: "/manifest.json",
  icons: [
    { rel: "apple-touch-icon", url: "/apple-touch-icon.png" },
    { rel: "icon", url: "/favicon-32x32.png" },
  ],
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

function asEnabled(value: string | undefined, fallback: boolean): boolean {
  if (!value) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function sanitizeQueryParam(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }
  const normalized = value.trim();
  if (/^[A-Za-z0-9_-]{1,40}$/.test(normalized)) {
    return normalized;
  }
  return fallback;
}

function buildCacheVersionCheckScript(versionEndpoint: string, versionQueryParam: string): string {
  const endpointJson = JSON.stringify(versionEndpoint);
  const queryParamJson = JSON.stringify(versionQueryParam);
  return `(function () {
  const root = document.getElementById("cms-root");
  if (!root || !root.dataset) return;
  const currentHash = (root.dataset.contentHash || "").trim();
  if (!currentHash) return;

  const endpoint = ${endpointJson};
  const queryParam = ${queryParamJson};

  fetch(endpoint, {
    method: "GET",
    cache: "no-store",
    credentials: "same-origin",
    headers: { accept: "application/json" }
  })
    .then(function (response) {
      if (!response.ok) return null;
      return response.json();
    })
    .then(function (payload) {
      if (!payload || typeof payload.contentHash !== "string") return;
      const latestHash = payload.contentHash.trim();
      if (!latestHash || latestHash === currentHash) return;

      const url = new URL(window.location.href);
      if (url.searchParams.get(queryParam) === latestHash) return;
      url.searchParams.set(queryParam, latestHash);
      window.location.replace(url.toString());
    })
    .catch(function () {
      // Keep rendering cached content when version checks fail.
    });
})();`;
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const monitoringScriptSrc = (process.env.APP_MONITORING_SCRIPT_SRC ?? "").trim();
  const monitoringScriptInline = (process.env.APP_MONITORING_SCRIPT_INLINE ?? "").trim();
  const googleAdsClientId = (process.env.APP_GOOGLE_ADS_CLIENT_ID ?? "").trim();
  const contentVersionCheckEnabled = asEnabled(
    process.env.APP_CONTENT_VERSION_CHECK_ENABLED,
    true,
  );
  const contentVersionEndpoint = (process.env.APP_CONTENT_VERSION_ENDPOINT ?? "/api/cache/version")
    .trim();
  const contentVersionQueryParam = sanitizeQueryParam(
    process.env.APP_CONTENT_VERSION_QUERY_PARAM,
    "cmsv",
  );
  const contentVersionCheckScript =
    contentVersionCheckEnabled && contentVersionEndpoint.length > 0
      ? buildCacheVersionCheckScript(contentVersionEndpoint, contentVersionQueryParam)
      : "";

  return (
    <html lang="en">
      <body>
        {children}
        {contentVersionCheckScript ? (
          <Script
            id="app-content-version-check"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{ __html: contentVersionCheckScript }}
          />
        ) : null}
        {monitoringScriptSrc ? (
          <Script id="app-monitoring-src" src={monitoringScriptSrc} strategy="afterInteractive" />
        ) : null}
        {monitoringScriptInline ? (
          <Script
            id="app-monitoring-inline"
            strategy="afterInteractive"
            dangerouslySetInnerHTML={{ __html: monitoringScriptInline }}
          />
        ) : null}
        {googleAdsClientId ? (
          <Script
            id="app-google-ads"
            async
            strategy="afterInteractive"
            src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${googleAdsClientId}`}
            crossOrigin="anonymous"
          />
        ) : null}
      </body>
    </html>
  );
}
