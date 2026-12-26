import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import withPWAInit from "@ducanh2912/next-pwa";
import type { NextConfig } from "next";
import path from "node:path";
import { isBrowserSubscriptionRequest } from "./worker/browser-subscription-cache.js";
import {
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

export default withPWAInit({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: true,
  sw: "sw.js",
  buildExcludes: ["app-build-manifest.json"],
  // The active shell must fetch the newly deployed release metadata from the
  // network while its previous service worker is still controlling the page.
  publicExcludes: ["!release-metadata.json"],
  extendDefaultRuntimeCaching: true,
  workboxOptions: {
    // Updates are prepared in the waiting state and activated through UpdateService.
    skipWaiting: false,
    clientsClaim: true,
    runtimeCaching: [
      {
        // The subscription HTTP fallback requires a live response for this browser.
        urlPattern: isBrowserSubscriptionRequest,
        handler: "NetworkOnly",
        method: "GET",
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
      {
        urlPattern: ({ sameOrigin, url: { pathname } }) =>
          !sameOrigin &&
          (pathname.includes("/protocol/openid-connect/") ||
            pathname.startsWith("/v1/auth/")),
        handler: "NetworkOnly",
        method: "GET",
      },
    ],
  },
})(nextConfig);
