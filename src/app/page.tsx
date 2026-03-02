import {
  fetchAppShellContent,
  fetchAppShellOriginContent,
  type AppShellContent,
} from "@lib/cms/directus";
import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { cache } from "react";
import CmsModuleHydrator from "./CmsModuleHydrator";
import FloatingWidgetDock from "./FloatingWidgetDock";
import ThemeModeSelector from "./ThemeModeSelector";

export const dynamic = "force-dynamic";

const DEFAULT_HEAD_TITLE = "Suncoast Home";
const DEFAULT_HEAD_DESCRIPTION = "CMS-driven app shell that renders Directus HTML through GraphQL.";
const DEFAULT_HEAD_THEME_COLOR = "#ffffff";
const DEFAULT_HEAD_GENERATOR = "Next.js";

function hasRenderableContent(content: AppShellContent): boolean {
  return content.renderedHtml.trim().length > 0;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function allowRuntimeOriginFallback(): boolean {
  const value = process.env.DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH;
  if (!value) {
    return false;
  }

  const normalized = value.trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(normalized);
}

function resolveThemeStyleMedia(mode: "auto" | "light" | "dark"): {
  light: string;
  dark: string;
} {
  if (mode === "light") {
    return { light: "all", dark: "not all" };
  }
  if (mode === "dark") {
    return { light: "not all", dark: "all" };
  }
  return { light: "all", dark: "(prefers-color-scheme: dark)" };
}

function buildGoogleAnalyticsBootstrapScript(measurementId: string): string {
  const measurementIdJson = JSON.stringify(measurementId);
  return `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', ${measurementIdJson});`;
}

function buildOpenObserveRumInitScript(config: Record<string, unknown>): string {
  const configJson = JSON.stringify(config ?? {});
  return `(function () {
  var rawConfig = ${configJson};
  var config = (rawConfig && typeof rawConfig === "object") ? rawConfig : {};
  var initPath = typeof config.__initPath === "string" && config.__initPath.trim().length > 0
    ? config.__initPath.trim()
    : "openobserveRum.init";
  var payload = Object.assign({}, config);
  delete payload.__initPath;

  function resolvePath(path) {
    var cursor = window;
    var segments = String(path || "").split(".");
    for (var i = 0; i < segments.length; i += 1) {
      var segment = segments[i];
      if (!segment) return undefined;
      cursor = cursor ? cursor[segment] : undefined;
    }
    return cursor;
  }

  function resolveInit() {
    var candidates = [
      initPath,
      "openobserveRum.init",
      "openobserve.init",
      "OpenObserve.init",
      "O2Rum.init"
    ];

    for (var i = 0; i < candidates.length; i += 1) {
      var fn = resolvePath(candidates[i]);
      if (typeof fn === "function") {
        return fn;
      }
    }
    return undefined;
  }

  function attemptInit() {
    var initFn = resolveInit();
    if (typeof initFn !== "function") {
      return false;
    }
    try {
      initFn(payload);
    } catch (_error) {
      return true;
    }
    return true;
  }

  if (attemptInit()) {
    return;
  }

  var attempts = 0;
  var maxAttempts = 60;
  var intervalId = setInterval(function () {
    attempts += 1;
    if (attemptInit() || attempts >= maxAttempts) {
      clearInterval(intervalId);
    }
  }, 250);
})();`;
}

function asNonEmptyString(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function inferIconMimeType(url: string): string | undefined {
  const normalized = url.trim().toLowerCase();
  if (normalized.endsWith(".svg") || normalized.includes(".svg?")) {
    return "image/svg+xml";
  }
  if (normalized.endsWith(".ico") || normalized.includes(".ico?")) {
    return "image/x-icon";
  }
  if (normalized.endsWith(".png") || normalized.includes(".png?")) {
    return "image/png";
  }
  return undefined;
}

function deriveSizedIconUrl(url: string | undefined, size: number): string | undefined {
  const source = asNonEmptyString(url);
  if (!source) return undefined;
  if (!/\/assets\/[^/?#]+/i.test(source)) {
    return source;
  }

  const isAbsolute = /^https?:\/\//i.test(source);
  try {
    const parsed = new URL(source, "https://cms.local");
    if (!parsed.searchParams.has("width")) parsed.searchParams.set("width", String(size));
    if (!parsed.searchParams.has("height")) parsed.searchParams.set("height", String(size));
    if (!parsed.searchParams.has("fit")) parsed.searchParams.set("fit", "cover");
    if (isAbsolute) {
      return parsed.toString();
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return source;
  }
}

function buildMetadataIcons(content: AppShellContent): Metadata["icons"] | undefined {
  type IconEntry = { url: string; sizes?: string; type?: string };
  const iconEntries: IconEntry[] = [];
  const pushIcon = (url: string | undefined, sizes?: string, type?: string) => {
    const normalizedUrl = asNonEmptyString(url);
    if (!normalizedUrl) return;
    const resolvedType = type ?? inferIconMimeType(normalizedUrl);
    const duplicate = iconEntries.some(
      (entry) =>
        entry.url === normalizedUrl &&
        (entry.sizes ?? "") === (sizes ?? "") &&
        (entry.type ?? "") === (resolvedType ?? ""),
    );
    if (duplicate) return;
    iconEntries.push({
      url: normalizedUrl,
      ...(sizes ? { sizes } : {}),
      ...(resolvedType ? { type: resolvedType } : {}),
    });
  };

  const baseIconUrl = asNonEmptyString(content.headIconUrl);
  const icon16 = asNonEmptyString(content.headIcon16Url) ?? deriveSizedIconUrl(baseIconUrl, 16);
  const icon32 = asNonEmptyString(content.headIcon32Url) ?? deriveSizedIconUrl(baseIconUrl, 32);
  const icon180 =
    asNonEmptyString(content.headIcon180Url) ??
    asNonEmptyString(content.headAppleTouchIconUrl) ??
    deriveSizedIconUrl(baseIconUrl, 180);
  const icon192 = asNonEmptyString(content.headIcon192Url) ?? deriveSizedIconUrl(baseIconUrl, 192);
  const icon512 = asNonEmptyString(content.headIcon512Url) ?? deriveSizedIconUrl(baseIconUrl, 512);
  const iconSvg = asNonEmptyString(content.headIconSvgUrl);
  const shortcut = asNonEmptyString(content.headShortcutIconUrl) ?? baseIconUrl;
  const maskIconUrl = asNonEmptyString(content.headMaskIconUrl);
  const maskIconColor = asNonEmptyString(content.headMaskIconColor);

  pushIcon(icon16, "16x16");
  pushIcon(icon32, "32x32");
  pushIcon(icon192, "192x192");
  pushIcon(icon512, "512x512");
  pushIcon(iconSvg, undefined, "image/svg+xml");
  pushIcon(baseIconUrl);

  const metadataIcons: NonNullable<Metadata["icons"]> = {};
  if (iconEntries.length > 0) {
    metadataIcons.icon = iconEntries;
  }

  if (shortcut) {
    metadataIcons.shortcut = [{ url: shortcut, ...(inferIconMimeType(shortcut) ? { type: inferIconMimeType(shortcut) } : {}) }];
  }

  if (icon180) {
    metadataIcons.apple = [{ url: icon180, sizes: "180x180", type: inferIconMimeType(icon180) }];
  }

  if (maskIconUrl) {
    metadataIcons.other = [
      {
        rel: "mask-icon",
        url: maskIconUrl,
        ...(maskIconColor ? { color: maskIconColor } : {}),
      },
    ];
  }

  if (Object.keys(metadataIcons).length > 0) {
    return metadataIcons;
  }

  // Force an explicit blank favicon when CMS icon fields are empty, so browsers
  // don't fall back to stale/default /favicon.ico assets.
  return {
    icon: [{ url: "data:," }],
    shortcut: [{ url: "data:," }],
  };
}

const resolvePageContent = cache(async (): Promise<AppShellContent> => {
  const cachedContent = await fetchAppShellContent();
  const shouldUseOriginFallback =
    allowRuntimeOriginFallback() && !hasRenderableContent(cachedContent);
  if (shouldUseOriginFallback) {
    return fetchAppShellOriginContent();
  }
  return cachedContent;
});

export async function generateMetadata(): Promise<Metadata> {
  const content = await resolvePageContent();

  const metadata: Metadata = {
    title: content.headTitle ?? DEFAULT_HEAD_TITLE,
    description: content.headDescription ?? DEFAULT_HEAD_DESCRIPTION,
    generator: content.headGenerator ?? DEFAULT_HEAD_GENERATOR,
  };

  if (content.headManifestUrl) {
    metadata.manifest = content.headManifestUrl;
  }

  const metadataIcons = buildMetadataIcons(content);
  if (metadataIcons) {
    metadata.icons = metadataIcons;
  }

  if (content.headCanonicalUrl) {
    metadata.alternates = { canonical: content.headCanonicalUrl };
  }
  if (content.headRobots) {
    metadata.robots = content.headRobots;
  }

  return metadata;
}

export async function generateViewport(): Promise<Viewport> {
  const content = await resolvePageContent();
  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    themeColor: content.headThemeColor ?? DEFAULT_HEAD_THEME_COLOR,
  };
}

export default async function HomePage() {
  const content = await resolvePageContent();

  const renderedHtml =
    content.renderedHtml.trim().length > 0
      ? content.renderedHtml
      : `<main class="cms-page cms-page-empty"><p>${escapeHtml(content.error ?? "No CMS HTML content is available yet.")}</p></main>`;
  const defaultThemeMode = content.themeMode ?? "auto";
  const themeSwitcherPosition = content.themeSwitcherPosition ?? "top-right";
  const themeSwitcherDockDirection = content.themeSwitcherDockDirection ?? "vertical";
  const themeStyleMedia = resolveThemeStyleMedia(defaultThemeMode);
  const hasThemeStyles = Boolean(content.themeCssLight || content.themeCssDark);
  const gaMeasurementId = content.analyticsGoogleMeasurementId ?? "";
  const gaBootstrapScript = gaMeasurementId
    ? buildGoogleAnalyticsBootstrapScript(gaMeasurementId)
    : "";
  const openObserveRumScriptUrl = content.analyticsOpenObserveRumScriptUrl ?? "";
  const openObserveRumConfig = content.analyticsOpenObserveRumConfig;
  const openObserveRumInitScript =
    openObserveRumScriptUrl && openObserveRumConfig
      ? buildOpenObserveRumInitScript(openObserveRumConfig)
      : "";

  return (
    <>
      {content.renderedCss ? (
        <style id="cms-layout-css" dangerouslySetInnerHTML={{ __html: content.renderedCss }} />
      ) : null}
      {content.themeCssLight ? (
        <style
          id="cms-theme-css-light"
          media={themeStyleMedia.light}
          dangerouslySetInnerHTML={{ __html: content.themeCssLight }}
        />
      ) : null}
      {content.themeCssDark ? (
        <style
          id="cms-theme-css-dark"
          media={themeStyleMedia.dark}
          dangerouslySetInnerHTML={{ __html: content.themeCssDark }}
        />
      ) : null}
      <div
        id="cms-root"
        data-source={content.source}
        data-cache-state={content.cacheState}
        data-cache-key={content.cacheKey}
        data-content-hash={content.contentHash ?? ""}
        data-theme-mode-default={defaultThemeMode}
        data-theme-switcher-position={themeSwitcherPosition}
        data-theme-switcher-dock-direction={themeSwitcherDockDirection}
        dangerouslySetInnerHTML={{ __html: renderedHtml }}
      />
      <FloatingWidgetDock position={themeSwitcherPosition} direction={themeSwitcherDockDirection}>
        <ThemeModeSelector defaultMode={defaultThemeMode} enabled={hasThemeStyles} />
      </FloatingWidgetDock>
      <CmsModuleHydrator />
      {gaMeasurementId ? (
        <>
          <Script
            id="cms-ga-src"
            strategy="afterInteractive"
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaMeasurementId)}`}
          />
          {gaBootstrapScript ? (
            <Script
              id="cms-ga-bootstrap"
              strategy="afterInteractive"
              dangerouslySetInnerHTML={{ __html: gaBootstrapScript }}
            />
          ) : null}
        </>
      ) : null}
      {openObserveRumScriptUrl ? (
        <Script
          id="cms-openobserve-rum-src"
          strategy="afterInteractive"
          src={openObserveRumScriptUrl}
        />
      ) : null}
      {openObserveRumInitScript ? (
        <Script
          id="cms-openobserve-rum-init"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{ __html: openObserveRumInitScript }}
        />
      ) : null}
    </>
  );
}
