import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import withPWAInit from "next-pwa";

initOpenNextCloudflareForDev();

const nextConfig = {
  productionBrowserSourceMaps: process.env.OPENOBSERVE_SOURCEMAPS_ENABLED === "true",
  reactStrictMode: true,
};

export default withPWAInit({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: true,
  skipWaiting: true,
  sw: "sw.js",
  buildExcludes: ["app-build-manifest.json"],
})(nextConfig);
