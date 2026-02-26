import {
  fetchAppShellContent,
  fetchAppShellOriginContent,
  type AppShellContent,
} from "@lib/cms/directus";
import CmsModuleHydrator from "./CmsModuleHydrator";
import FloatingWidgetDock from "./FloatingWidgetDock";
import ThemeModeSelector from "./ThemeModeSelector";

export const dynamic = "force-dynamic";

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

export default async function HomePage() {
  const cachedContent = await fetchAppShellContent();

  const shouldUseOriginFallback =
    allowRuntimeOriginFallback() && !hasRenderableContent(cachedContent);
  const content = shouldUseOriginFallback
    ? await fetchAppShellOriginContent()
    : cachedContent;

  const renderedHtml =
    content.renderedHtml.trim().length > 0
      ? content.renderedHtml
      : `<main class="cms-page cms-page-empty"><p>${escapeHtml(content.error ?? "No CMS HTML content is available yet.")}</p></main>`;
  const defaultThemeMode = content.themeMode ?? "auto";
  const themeSwitcherPosition = content.themeSwitcherPosition ?? "top-right";
  const themeSwitcherDockDirection = content.themeSwitcherDockDirection ?? "vertical";
  const themeStyleMedia = resolveThemeStyleMedia(defaultThemeMode);
  const hasThemeStyles = Boolean(content.themeCssLight || content.themeCssDark);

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
    </>
  );
}
