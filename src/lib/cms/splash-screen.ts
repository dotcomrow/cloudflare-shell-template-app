import type { AppShellContent } from "./directus/types";

type SplashContent = Pick<
  AppShellContent,
  "contentHash" | "headSplashImageUrl" | "slug"
>;

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export function cmsSplashImageRouteUrl(content: SplashContent): string {
  const params = new URLSearchParams();
  const contentHash = asNonEmptyString(content.contentHash);
  const slug = asNonEmptyString(content.slug);
  if (contentHash) {
    params.set("cmsv", contentHash);
  }
  if (slug) {
    params.set("slug", slug);
  }
  const query = params.toString();
  return `/api/cms/splash-image${query ? `?${query}` : ""}`;
}

export function buildAppleSplashBootstrapScript(content: SplashContent): string {
  if (!asNonEmptyString(content.headSplashImageUrl)) {
    return "";
  }

  const endpointJson = JSON.stringify(cmsSplashImageRouteUrl(content));
  return `(function () {
  try {
    var screenWidth = Math.round(window.screen.width || 0);
    var screenHeight = Math.round(window.screen.height || 0);
    var rawDpr = Number(window.devicePixelRatio || 1);
    var dpr = Math.max(1, Math.min(4, Math.round(rawDpr * 100) / 100));
    if (!screenWidth || !screenHeight) return;

    document.querySelectorAll('link[data-cms-apple-splash="true"]').forEach(function (link) {
      link.remove();
    });

    var endpoint = ${endpointJson};
    var shortEdge = Math.min(screenWidth, screenHeight);
    var longEdge = Math.max(screenWidth, screenHeight);
    var addStartupImage = function (orientation, cssWidth, cssHeight) {
      var imageUrl = new URL(endpoint, window.location.origin);
      imageUrl.searchParams.set("width", String(Math.round(cssWidth * dpr)));
      imageUrl.searchParams.set("height", String(Math.round(cssHeight * dpr)));

      var link = document.createElement("link");
      link.rel = "apple-touch-startup-image";
      link.href = imageUrl.toString();
      link.media = "screen and (device-width: " + shortEdge + "px)"
        + " and (device-height: " + longEdge + "px)"
        + " and (-webkit-device-pixel-ratio: " + dpr + ")"
        + " and (orientation: " + orientation + ")";
      link.dataset.cmsAppleSplash = "true";
      document.head.appendChild(link);
    };

    addStartupImage("portrait", shortEdge, longEdge);
    addStartupImage("landscape", longEdge, shortEdge);
  } catch (error) {
    // The regular PWA launch screen remains available when startup-image setup fails.
  }
})();`;
}
