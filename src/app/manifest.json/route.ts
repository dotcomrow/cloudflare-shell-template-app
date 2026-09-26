import {
  fetchAppShellContent,
  normalizeCmsContentSlug,
  resolveCmsLanguageFromAcceptLanguage,
  type AppShellContent,
} from "@lib/cms/directus";
import {
  deriveSizedCmsIconUrl,
  normalizeDataImageUrl,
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
const DEFAULT_ACCENT_COLOR = "#326CE5";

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

function escapeSvgText(value: string): string {
  return value.replace(/[&<>]/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      default:
        return char;
    }
  });
}

function normalizeSvgColor(value: string | undefined, fallback: string): string {
  const normalized = asNonEmptyString(value);
  if (!normalized) return fallback;
  if (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?(?:[0-9a-f]{2})?$/i.test(normalized)) {
    return normalized;
  }
  return fallback;
}

function svgToDataImageUrl(svg: string): string {
  return normalizeDataImageUrl(`data:image/svg+xml;utf8,${svg}`)
    ?? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function buildFallbackManifestIconDataUrl(content: AppShellContent): string {
  const accentColor = normalizeSvgColor(content.headThemeColor, DEFAULT_ACCENT_COLOR);
  const backgroundColor = normalizeSvgColor(content.headThemeColor, DEFAULT_THEME_COLOR);
  return svgToDataImageUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">`
    + `<rect width="512" height="512" rx="112" fill="${backgroundColor}"/>`
    + `<path d="M256 86 378 156v140L256 426 134 296V156z" fill="none" stroke="${accentColor}" stroke-width="34" stroke-linejoin="round"/>`
    + `<circle cx="256" cy="232" r="48" fill="none" stroke="#ffffff" stroke-width="28"/>`
    + `<path d="M196 326c38 30 82 30 120 0" fill="none" stroke="#ffffff" stroke-width="28" stroke-linecap="round"/>`
    + `</svg>`,
  );
}

function buildFallbackManifestScreenshotDataUrl(
  content: AppShellContent,
  formFactor: "wide" | "narrow",
  name: string,
): string {
  const wide = formFactor === "wide";
  const width = wide ? 1280 : 390;
  const height = wide ? 720 : 844;
  const title = escapeSvgText(name);
  const description = escapeSvgText(asNonEmptyString(content.headDescription) ?? "Suncoast Systems");
  const backgroundColor = normalizeSvgColor(content.headThemeColor, DEFAULT_THEME_COLOR);
  const accentColor = DEFAULT_ACCENT_COLOR;
  const titleX = wide ? 108 : 36;
  const titleY = wide ? 258 : 278;
  const descriptionY = wide ? 318 : 334;
  const cardX = wide ? 92 : 24;
  const cardY = wide ? 120 : 146;
  const cardWidth = wide ? 1096 : 342;
  const cardHeight = wide ? 480 : 560;

  return svgToDataImageUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<rect width="${width}" height="${height}" fill="${backgroundColor}"/>`
    + `<rect x="${cardX}" y="${cardY}" width="${cardWidth}" height="${cardHeight}" rx="34" fill="#ffffff" opacity="0.94"/>`
    + `<circle cx="${titleX + 40}" cy="${titleY - 82}" r="34" fill="${accentColor}"/>`
    + `<path d="M${titleX + 40} ${titleY - 105}  ${titleX + 61} ${titleY - 92}v25l-${21} 13-${21}-${13}v-25z" fill="none" stroke="#ffffff" stroke-width="8" stroke-linejoin="round"/>`
    + `<text x="${titleX}" y="${titleY}" font-family="Inter, Arial, sans-serif" font-size="${wide ? 58 : 34}" font-weight="700" fill="#0f172a">${title}</text>`
    + `<text x="${titleX}" y="${descriptionY}" font-family="Inter, Arial, sans-serif" font-size="${wide ? 25 : 18}" fill="#334155">${description}</text>`
    + `<rect x="${titleX}" y="${descriptionY + 62}" width="${wide ? 420 : 250}" height="18" rx="9" fill="${accentColor}" opacity="0.22"/>`
    + `<rect x="${titleX}" y="${descriptionY + 102}" width="${wide ? 620 : 292}" height="18" rx="9" fill="#0f172a" opacity="0.12"/>`
    + `<rect x="${titleX}" y="${descriptionY + 142}" width="${wide ? 520 : 224}" height="18" rx="9" fill="#0f172a" opacity="0.10"/>`
    + `</svg>`,
  );
}

function manifestAssetUrl(source: string | undefined): string | undefined {
  const normalized = asNonEmptyString(source);
  if (!normalized) return undefined;
  return normalizeDataImageUrl(normalized) ?? undefined;
}

function pushManifestIcon(
  icons: WebAppManifestIcon[],
  source: string | undefined,
  sizes: string,
): void {
  const src = manifestAssetUrl(source);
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
  const fallbackIconUrl = buildFallbackManifestIconDataUrl(content);
  const baseIconUrl =
    asNonEmptyString(content.headIconUrl)
    ?? asNonEmptyString(content.headIconSvgUrl)
    ?? fallbackIconUrl;

  pushManifestIcon(
    icons,
    asNonEmptyString(content.headIcon192Url) ?? deriveSizedCmsIconUrl(baseIconUrl, 192) ?? fallbackIconUrl,
    "192x192",
  );
  pushManifestIcon(
    icons,
    deriveSizedCmsIconUrl(baseIconUrl, 256) ?? fallbackIconUrl,
    "256x256",
  );
  pushManifestIcon(
    icons,
    asNonEmptyString(content.headIcon512Url) ?? deriveSizedCmsIconUrl(baseIconUrl, 512) ?? fallbackIconUrl,
    "512x512",
  );
  pushManifestIcon(
    icons,
    asNonEmptyString(content.headIconSvgUrl) ?? fallbackIconUrl,
    "any",
  );

  return icons.length > 0 ? icons : undefined;
}

function buildManifestScreenshots(
  name: string,
  content: AppShellContent,
): WebAppManifestScreenshot[] | undefined {
  const screenshots: WebAppManifestScreenshot[] = [];
  const wideScreenshot =
    manifestAssetUrl(content.headManifestScreenshotWideUrl)
    ?? buildFallbackManifestScreenshotDataUrl(content, "wide", name);
  const narrowScreenshot =
    manifestAssetUrl(content.headManifestScreenshotNarrowUrl)
    ?? buildFallbackManifestScreenshotDataUrl(content, "narrow", name);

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
  const screenshots = buildManifestScreenshots(name, content);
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
