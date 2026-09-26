import {
  fetchAppShellContent,
  normalizeCmsContentSlug,
  resolveCmsLanguageFromAcceptLanguage,
  type AppShellContent,
} from "@lib/cms/directus";
import {
  cmsIconRouteUrl,
  imageMimeTypeFromSource,
  selectCmsIconUrl,
  type CmsIconKind,
} from "@lib/cms/icon-response";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

type WebAppManifestIcon = {
  src: string;
  sizes: string;
  purpose: "any";
  type?: string;
};

type WebAppManifestScreenshot = {
  src: string;
  sizes: string;
  form_factor?: "narrow" | "wide";
  label?: string;
  type?: string;
};

type WebAppManifest = {
  name: string;
  short_name: string;
  description?: string;
  theme_color?: string;
  background_color?: string;
  display: "standalone";
  orientation: "portrait";
  display_override: ["standalone"];
  scope: string;
  start_url: string;
  lang?: string;
  icons?: WebAppManifestIcon[];
  screenshots?: WebAppManifestScreenshot[];
};

const DEFAULT_MANIFEST_NAME = "Suncoast Home";
const DEFAULT_SHORT_NAME = "Suncoast";
const DEFAULT_THEME_COLOR = "#0f1d2f";
const DEFAULT_BACKGROUND_COLOR = "#091a2f";
const DEFAULT_MANIFEST_ICON_TYPE = "image/png";
const DEFAULT_MANIFEST_SCREENSHOT_TYPE = "image/png";
const SUPPORTED_MANIFEST_ICON_TYPES = new Set(["image/png", "image/webp"]);
const SUPPORTED_MANIFEST_SCREENSHOT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function cmsManifestScreenshotRouteUrl(
  kind: "wide" | "narrow",
  contentHash?: string,
  slug?: string,
): string {
  const params = new URLSearchParams({ kind });
  const cmsv = asNonEmptyString(contentHash);
  if (cmsv) {
    params.set("cmsv", cmsv);
  }
  const pageSlug = asNonEmptyString(slug);
  if (pageSlug) {
    params.set("slug", pageSlug);
  }
  return `/api/cms/manifest-screenshot?${params.toString()}`;
}

function pushManifestIcon(
  icons: WebAppManifestIcon[],
  content: AppShellContent,
  kind: CmsIconKind,
  sizes: string,
): void {
  const mimeType = manifestIconType(content, kind);

  icons.push({
    src: cmsIconRouteUrl(kind, content.contentHash, content.slug),
    sizes,
    purpose: "any",
    ...(mimeType ? { type: mimeType } : {}),
  });
}

function buildManifestIcons(content: AppShellContent): WebAppManifestIcon[] {
  const icons: WebAppManifestIcon[] = [];
  pushManifestIcon(icons, content, "icon-192", "192x192");
  pushManifestIcon(icons, content, "icon-512", "512x512");
  return icons;
}

function manifestIconType(content: AppShellContent, kind: CmsIconKind): string {
  const mimeType = imageMimeTypeFromSource(selectCmsIconUrl(content, kind));
  if (mimeType && SUPPORTED_MANIFEST_ICON_TYPES.has(mimeType)) {
    return mimeType;
  }
  return DEFAULT_MANIFEST_ICON_TYPE;
}

function buildManifestScreenshots(content: AppShellContent): WebAppManifestScreenshot[] {
  const wideType = manifestScreenshotType(content.headManifestScreenshotWideUrl);
  const narrowType = manifestScreenshotType(content.headManifestScreenshotNarrowUrl);
  return [
    {
      src: cmsManifestScreenshotRouteUrl("wide", content.contentHash, content.slug),
      sizes: "1280x720",
      form_factor: "wide",
      label: "Home screen",
      ...(wideType ? { type: wideType } : {}),
    },
    {
      src: cmsManifestScreenshotRouteUrl("narrow", content.contentHash, content.slug),
      sizes: "390x844",
      form_factor: "narrow",
      label: "Home screen",
      ...(narrowType ? { type: narrowType } : {}),
    },
  ];
}

function manifestScreenshotType(source: string | undefined): string | undefined {
  const mimeType = imageMimeTypeFromSource(source);
  if (!source || (mimeType && !SUPPORTED_MANIFEST_SCREENSHOT_TYPES.has(mimeType))) {
    return DEFAULT_MANIFEST_SCREENSHOT_TYPE;
  }
  return mimeType;
}

function resolveManifestName(content: AppShellContent): string {
  return asNonEmptyString(content.headTitle) ?? DEFAULT_MANIFEST_NAME;
}

function resolveManifestShortName(name: string): string {
  const compact = name.replace(/\s+/g, " ").trim();
  if (!compact) return DEFAULT_SHORT_NAME;
  if (compact.length <= 20) return compact;
  const firstWords = compact.split(" ").slice(0, 2).join(" ");
  return firstWords.length > 0 && firstWords.length <= 20
    ? firstWords
    : DEFAULT_SHORT_NAME;
}

function resolveStartUrl(content: AppShellContent): string {
  const slug = normalizeCmsContentSlug(content.slug);
  if (!slug || slug === "home") {
    return "/";
  }
  return `/${slug}`;
}

export async function GET(request: NextRequest): Promise<Response> {
  const slug = normalizeCmsContentSlug(request.nextUrl.searchParams.get("slug"));
  const languageCode = resolveCmsLanguageFromAcceptLanguage(
    request.headers.get("accept-language"),
  );
  const content = await fetchAppShellContent({ slug, languageCode });
  const name = resolveManifestName(content);
  const manifest: WebAppManifest = {
    name,
    short_name: resolveManifestShortName(name),
    ...(content.headDescription ? { description: content.headDescription } : {}),
    theme_color: content.headThemeColor ?? DEFAULT_THEME_COLOR,
    background_color: DEFAULT_BACKGROUND_COLOR,
    display: "standalone",
    orientation: "portrait",
    display_override: ["standalone"],
    scope: "/",
    start_url: resolveStartUrl(content),
    lang: content.resolvedLanguageCode ?? content.languageCode,
    icons: buildManifestIcons(content),
    screenshots: buildManifestScreenshots(content),
  };

  return new Response(JSON.stringify(manifest, null, 2), {
    headers: {
      "Cache-Control": "public, max-age=300, stale-while-revalidate=86400",
      "Content-Type": "application/manifest+json; charset=utf-8",
      Vary: "Accept-Language",
    },
  });
}
