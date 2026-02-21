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

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const monitoringScriptSrc = (process.env.APP_MONITORING_SCRIPT_SRC ?? "").trim();
  const monitoringScriptInline = (process.env.APP_MONITORING_SCRIPT_INLINE ?? "").trim();
  const googleAdsClientId = (process.env.APP_GOOGLE_ADS_CLIENT_ID ?? "").trim();

  return (
    <html lang="en">
      <body>
        {children}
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
