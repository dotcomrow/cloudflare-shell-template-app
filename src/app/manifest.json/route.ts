import {
  fetchAppShellContent,
  normalizeCmsContentSlug,
  resolveCmsLanguageFromAcceptLanguage,
  type AppShellContent,
} from "@lib/cms/directus";
import {
  cmsIconRouteUrl,
  deriveSizedCmsIconUrl,
  isDataImageUrl,
  type CmsIconKind,
} from "@lib/cms/icon-response";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

type WebAppManifestIcon = {
  src: string;
  type?: string;
  sizes?: string;
  purpose?: "any" | "maskable" | "monochrome";
};

type WebAppManifestScreenshot = {
  src: string;
  type?: string;
  sizes?: string;
  form_factor?: "narrow" | "wide";
  label?: string;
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

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function inferImageMimeType(value: string | undefined): string | undefined {
  const normalized = asNonEmptyString(value)?.toLowerCase();
  if (!normalized) return undefined;
  const dataMime = normalized.match(/^data:([^;,]+)/);
  if (dataMime?.[1]) {
    return dataMime[1];
  }
  if (normalized.endsWith(".svg") || normalized.includes(".svg?")) {
    return "image/svg+xml";
  }
  if (normalized.endsWith(".png") || normalized.includes(".png?")) {
    return "image/png";
  }
  if (
    normalized.endsWith(".jpg") ||
    normalized.endsWith(".jpeg") ||
    normalized.includes(".jpg?") ||
    normalized.includes(".jpeg?")
  ) {
    return "image/jpeg";
  }
  if (normalized.endsWith(".webp") || normalized.includes(".webp?")) {
    return "image/webp";
  }
  return undefined;
}

function manifestAssetUrl(
  content: AppShellContent,
  source: string | undefined,
  kind?: CmsIconKind,
): string | undefined {
  const normalized = asNonEmptyString(source);
  if (!normalized) return undefined;
  if (kind && isDataImageUrl(normalized)) {
    return cmsIconRouteUrl(kind, content.contentHash, content.slug);
  }
  return normalized;
}

function pushManifestIcon(
  content: AppShellContent,
  icons: WebAppManifestIcon[],
  source: string | undefined,
  sizes: string,
  kind?: CmsIconKind,
): void {
  const src = manifestAssetUrl(content, source, kind);
  if (!src) return;

  const type = inferImageMimeType(src);
  const duplicate = icons.some(
    (entry) =>
      entry.src === src &&
      (entry.sizes ?? "") === sizes &&
      (entry.type ?? "") === (type ?? ""),
  );
  if (duplicate) return;

  icons.push({
    src,
    sizes,
    ...(type ? { type } : {}),
  });
}

function buildManifestIcons(content: AppShellContent): WebAppManifestIcon[] | undefined {
  const icons: WebAppManifestIcon[] = [];
  const baseIconUrl = asNonEmptyString(content.headIconUrl);

  pushManifestIcon(
    content,
    icons,
    asNonEmptyString(content.headIcon192Url) ?? deriveSizedCmsIconUrl(baseIconUrl, 192),
    "192x192",
    "icon-192",
  );
  pushManifestIcon(
    content,
    icons,
    deriveSizedCmsIconUrl(baseIconUrl, 256),
    "256x256",
  );
  pushManifestIcon(
    content,
    icons,
    asNonEmptyString(content.headIcon512Url) ?? deriveSizedCmsIconUrl(baseIconUrl, 512),
    "512x512",
    "icon-512",
  );
  pushManifestIcon(
    content,
    icons,
    asNonEmptyString(content.headIconSvgUrl),
    "any",
    "icon-svg",
  );

  return icons.length > 0 ? icons : undefined;
}

function buildManifestScreenshots(
  content: AppShellContent,
): WebAppManifestScreenshot[] | undefined {
  const screenshots: WebAppManifestScreenshot[] = [];
  const wideScreenshot = asNonEmptyString(content.headManifestScreenshotWideUrl);
  const narrowScreenshot = asNonEmptyString(content.headManifestScreenshotNarrowUrl);

  if (wideScreenshot) {
    screenshots.push({
      src: wideScreenshot,
      sizes: "2800x1600",
      type: inferImageMimeType(wideScreenshot),
      form_factor: "wide",
      label: "Home screen",
    });
  }
  if (narrowScreenshot) {
    screenshots.push({
      src: narrowScreenshot,
      sizes: "1300x1600",
      type: inferImageMimeType(narrowScreenshot),
      form_factor: "narrow",
      label: "Home screen",
    });
  }

  return screenshots.length > 0 ? screenshots : undefined;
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
  const icons = buildManifestIcons(content);
  const screenshots = buildManifestScreenshots(content);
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
    ...(icons ? { icons } : {}),
    ...(screenshots ? { screenshots } : {}),
  };

  return new Response(JSON.stringify(manifest, null, 2), {
    headers: {
      "Cache-Control": "public, max-age=300, stale-while-revalidate=86400",
      "Content-Type": "application/manifest+json; charset=utf-8",
      Vary: "Accept-Language",
    },
  });
}
