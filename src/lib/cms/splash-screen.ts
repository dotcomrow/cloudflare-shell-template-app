import type { AppShellContent } from "./directus/types";

type SplashContent = Pick<
  AppShellContent,
  "contentHash" | "headSplashImageUrl" | "slug"
>;

export type AppleStartupImage = {
  media: string;
  url: string;
};

type AppleScreenProfile = {
  cssHeight: number;
  cssWidth: number;
  dpr: number;
};

// Apple selects native startup artwork before application JavaScript runs, so
// these links must be present in the initial document. The shell-rendered
// startup overlay remains the responsive fallback for other/future sizes.
const APPLE_SCREEN_PROFILES: AppleScreenProfile[] = [
  { cssWidth: 440, cssHeight: 956, dpr: 3 },
  { cssWidth: 430, cssHeight: 932, dpr: 3 },
  { cssWidth: 428, cssHeight: 926, dpr: 3 },
  { cssWidth: 414, cssHeight: 896, dpr: 3 },
  { cssWidth: 414, cssHeight: 896, dpr: 2 },
  { cssWidth: 414, cssHeight: 736, dpr: 3 },
  { cssWidth: 402, cssHeight: 874, dpr: 3 },
  { cssWidth: 393, cssHeight: 852, dpr: 3 },
  { cssWidth: 390, cssHeight: 844, dpr: 3 },
  { cssWidth: 375, cssHeight: 812, dpr: 3 },
  { cssWidth: 375, cssHeight: 667, dpr: 2 },
  { cssWidth: 320, cssHeight: 568, dpr: 2 },
  { cssWidth: 1024, cssHeight: 1366, dpr: 2 },
  { cssWidth: 834, cssHeight: 1194, dpr: 2 },
  { cssWidth: 820, cssHeight: 1180, dpr: 2 },
  { cssWidth: 744, cssHeight: 1133, dpr: 2 },
  { cssWidth: 834, cssHeight: 1112, dpr: 2 },
  { cssWidth: 768, cssHeight: 1024, dpr: 2 },
];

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

function sizedSplashImageUrl(
  content: SplashContent,
  width: number,
  height: number,
): string {
  const endpoint = cmsSplashImageRouteUrl(content);
  const separator = endpoint.includes("?") ? "&" : "?";
  return `${endpoint}${separator}width=${width}&height=${height}`;
}

export function buildAppleStartupImages(content: SplashContent): AppleStartupImage[] {
  if (!asNonEmptyString(content.headSplashImageUrl)) {
    return [];
  }

  return APPLE_SCREEN_PROFILES.flatMap(({ cssWidth, cssHeight, dpr }) => {
    const mediaBase = `screen and (device-width: ${cssWidth}px) and (device-height: ${cssHeight}px) and (-webkit-device-pixel-ratio: ${dpr})`;
    return [
      {
        url: sizedSplashImageUrl(content, cssWidth * dpr, cssHeight * dpr),
        media: `${mediaBase} and (orientation: portrait)`,
      },
      {
        url: sizedSplashImageUrl(content, cssHeight * dpr, cssWidth * dpr),
        media: `${mediaBase} and (orientation: landscape)`,
      },
    ];
  });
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
