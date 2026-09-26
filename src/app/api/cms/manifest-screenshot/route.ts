import {
  fetchAppShellContent,
  normalizeCmsContentSlug,
  type AppShellContent,
} from "@lib/cms/directus";
import { respondWithCmsImageSource } from "@lib/cms/icon-response";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const DEFAULT_THEME_COLOR = "#0f1d2f";
const DEFAULT_ACCENT_COLOR = "#326CE5";

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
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

function buildFallbackManifestScreenshotSvg(
  content: AppShellContent,
  formFactor: "wide" | "narrow",
): string {
  const wide = formFactor === "wide";
  const width = wide ? 1280 : 390;
  const height = wide ? 720 : 844;
  const title = escapeSvgText(asNonEmptyString(content.headTitle) ?? "Suncoast Home");
  const description = escapeSvgText(asNonEmptyString(content.headDescription) ?? "Suncoast Systems");
  const backgroundColor = normalizeSvgColor(content.headThemeColor, DEFAULT_THEME_COLOR);
  const titleX = wide ? 108 : 36;
  const titleY = wide ? 258 : 278;
  const descriptionY = wide ? 318 : 334;
  const cardX = wide ? 92 : 24;
  const cardY = wide ? 120 : 146;
  const cardWidth = wide ? 1096 : 342;
  const cardHeight = wide ? 480 : 560;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<rect width="${width}" height="${height}" fill="${backgroundColor}"/>`
    + `<rect x="${cardX}" y="${cardY}" width="${cardWidth}" height="${cardHeight}" rx="34" fill="#ffffff" opacity="0.94"/>`
    + `<circle cx="${titleX + 40}" cy="${titleY - 82}" r="34" fill="${DEFAULT_ACCENT_COLOR}"/>`
    + `<path d="M${titleX + 40} ${titleY - 105} ${titleX + 61} ${titleY - 92}v25l-21 13-21-13v-25z" fill="none" stroke="#ffffff" stroke-width="8" stroke-linejoin="round"/>`
    + `<text x="${titleX}" y="${titleY}" font-family="Inter, Arial, sans-serif" font-size="${wide ? 58 : 34}" font-weight="700" fill="#0f172a">${title}</text>`
    + `<text x="${titleX}" y="${descriptionY}" font-family="Inter, Arial, sans-serif" font-size="${wide ? 25 : 18}" fill="#334155">${description}</text>`
    + `<rect x="${titleX}" y="${descriptionY + 62}" width="${wide ? 420 : 250}" height="18" rx="9" fill="${DEFAULT_ACCENT_COLOR}" opacity="0.22"/>`
    + `<rect x="${titleX}" y="${descriptionY + 102}" width="${wide ? 620 : 292}" height="18" rx="9" fill="#0f172a" opacity="0.12"/>`
    + `<rect x="${titleX}" y="${descriptionY + 142}" width="${wide ? 520 : 224}" height="18" rx="9" fill="#0f172a" opacity="0.10"/>`
    + `</svg>`;
}

function normalizeScreenshotKind(value: string | null): "wide" | "narrow" {
  const normalized = value?.trim().toLowerCase();
  return normalized === "narrow" || normalized === "screenshot-narrow" ? "narrow" : "wide";
}

export async function GET(request: NextRequest): Promise<Response> {
  const kind = normalizeScreenshotKind(request.nextUrl.searchParams.get("kind"));
  const slug = normalizeCmsContentSlug(request.nextUrl.searchParams.get("slug"));
  const content = await fetchAppShellContent({ slug });
  const source =
    kind === "wide"
      ? content.headManifestScreenshotWideUrl
      : content.headManifestScreenshotNarrowUrl;

  return respondWithCmsImageSource(request, source, {
    fallbackSvg: buildFallbackManifestScreenshotSvg(content, kind),
    notConfiguredMessage: "CMS manifest screenshot is not configured.",
  });
}
