import Script from "next/script";
import { headers } from "next/headers";
import { buildCspNonceBootstrapScript } from "@lib/csp/nonce";
import { resolveCmsLanguageFromAcceptLanguage } from "@lib/cms/directus";
import ScrollPositionGuard from "./ScrollPositionGuard";
import NavigationLoadingOverlay from "./NavigationLoadingOverlay";
import "./globals.css";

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
  const cmsSlug = (root.dataset.cmsSlug || "").trim();
  const cmsLanguage = (root.dataset.cmsLanguage || "").trim();
  const versionUrl = new URL(endpoint, window.location.origin);
  if (cmsSlug) {
    versionUrl.searchParams.set("slug", cmsSlug);
  }
  if (cmsLanguage) {
    versionUrl.searchParams.set("language", cmsLanguage);
  }

  fetch(versionUrl.toString(), {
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
      if (typeof window.__SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__ === "function") {
        window.__SUNCOAST_PRESERVE_SCROLL_BEFORE_NAVIGATION__("content-version-refresh");
      } else {
        try {
          window.sessionStorage.setItem("suncoast:shell:scroll-position:v1", JSON.stringify({
            capturedAt: Date.now(),
            href: window.location.href,
            reason: "content-version-refresh",
            snapshot: {
              bodyScrollLeft: document.body ? document.body.scrollLeft : 0,
              bodyScrollTop: document.body ? document.body.scrollTop : 0,
              documentScrollLeft: document.scrollingElement ? document.scrollingElement.scrollLeft : 0,
              documentScrollTop: document.scrollingElement ? document.scrollingElement.scrollTop : 0,
              elementSnapshots: [],
              windowScrollX: window.scrollX,
              windowScrollY: window.scrollY
            },
            version: 1
          }));
        } catch (error) {
        }
      }
      window.location.replace(url.toString());
    })
    .catch(function () {
      // Keep rendering cached content when version checks fail.
    });
})();`;
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  const languageCode = resolveCmsLanguageFromAcceptLanguage(
    requestHeaders.get("accept-language"),
  );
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
  const cspNonceBootstrapScript = nonce ? buildCspNonceBootstrapScript(nonce) : "";

  return (
    <html lang={languageCode}>
      <body>
        {cspNonceBootstrapScript ? (
          <Script
            id="app-csp-nonce-bootstrap"
            strategy="beforeInteractive"
            nonce={nonce}
            dangerouslySetInnerHTML={{ __html: cspNonceBootstrapScript }}
          />
        ) : null}
        <ScrollPositionGuard />
        <NavigationLoadingOverlay />
        {children}
        {contentVersionCheckScript ? (
          <Script
            id="app-content-version-check"
            strategy="afterInteractive"
            nonce={nonce}
            dangerouslySetInnerHTML={{ __html: contentVersionCheckScript }}
          />
        ) : null}
        {monitoringScriptSrc ? (
          <Script
            id="app-monitoring-src"
            src={monitoringScriptSrc}
            strategy="afterInteractive"
            nonce={nonce}
          />
        ) : null}
        {monitoringScriptInline ? (
          <Script
            id="app-monitoring-inline"
            strategy="afterInteractive"
            nonce={nonce}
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
            nonce={nonce}
          />
        ) : null}
      </body>
    </html>
  );
}
