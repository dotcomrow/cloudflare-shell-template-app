import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import withPWAInit, { runtimeCaching } from "@ducanh2912/next-pwa";
import type { NextConfig } from "next";
import path from "node:path";
import {
  isApiRequest,
  isUncachedDataRequest,
  isRequestContextDocument,
  isRequestContextRscPayload,
} from "./src/lib/pwa/page-runtime-cache-policy";

initOpenNextCloudflareForDev();

const nextConfig: NextConfig = {
  productionBrowserSourceMaps: process.env.OPENOBSERVE_SOURCEMAPS_ENABLED === "true",
  reactStrictMode: true,
  webpack(config, { isServer }) {
    if (!isServer) config.output.trustedTypes = { policyName: "suncoast-webpack" };
    config.resolve.alias = {
      ...config.resolve.alias,
      "@dotcomrow/shell-contract": path.resolve(
        process.cwd(),
        "packages/shell-contract/dist/index.js",
      ),
    };
    config.module.rules.push({
      test: /@resvg[/\\]resvg-wasm[/\\]index_bg\.wasm$/,
      type: "asset",
      parser: {
        dataUrlCondition: {
          maxSize: 4 * 1024 * 1024,
        },
      },
    });
    return config;
  },
};

const staticAssetCacheNames = new Set([
  "google-fonts-webfonts",
  "google-fonts-stylesheets",
  "static-font-assets",
  "static-image-assets",
  "next-static-js-assets",
  "next-image",
  "static-audio-assets",
  "static-video-assets",
  "static-js-assets",
  "static-style-assets",
]);

export default withPWAInit({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: true,
  sw: "sw.js",
  cacheStartUrl: false,
  dynamicStartUrl: false,
  buildExcludes: ["app-build-manifest.json"],
  // The active shell must fetch the newly deployed release metadata from the
  // network while its previous service worker is still controlling the page.
  publicExcludes: ["!release-metadata.json"],
  workboxOptions: {
    // Updates are prepared in the waiting state and activated through UpdateService.
    skipWaiting: false,
    clientsClaim: true,
    runtimeCaching: [
      {
        urlPattern: isApiRequest,
        handler: "NetworkOnly",
        method: "GET",
        options: { fetchOptions: { cache: "no-store" } },
      },
      {
        urlPattern: isUncachedDataRequest,
        handler: "NetworkOnly",
        method: "GET",
        options: { fetchOptions: { cache: "no-store" } },
      },
      {
        // Flutter browser assets use stable names and must stay in sync on rollout.
        urlPattern: ({ sameOrigin, url: { pathname } }) =>
          sameOrigin &&
          (pathname === "/flutter" || pathname.startsWith("/flutter/")),
        handler: "NetworkOnly",
        method: "GET",
      },
      {
        // CMS pages can contain authentication or browser-enrollment state in
        // their first server render. Never reuse a document captured for a
        // different request context.
        urlPattern: isRequestContextDocument,
        handler: "NetworkOnly",
        method: "GET",
      },
      {
        // Next router payloads carry the same request-specific server state as
        // full documents and must follow the same network-only policy.
        urlPattern: isRequestContextRscPayload,
        handler: "NetworkOnly",
        method: "GET",
      },
      // Runtime caching is opt-in for assets. The library's defaults also
      // include API, JSON, document and catch-all caches.
      ...runtimeCaching.filter(({ options }) =>
        staticAssetCacheNames.has(options?.cacheName ?? "")),
    ],
  },
})(nextConfig);
