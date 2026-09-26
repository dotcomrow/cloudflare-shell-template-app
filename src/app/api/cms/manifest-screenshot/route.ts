import {
  fetchAppShellContent,
  normalizeCmsContentSlug,
} from "@lib/cms/directus";
import {
  imageMimeTypeFromSource,
  respondWithCmsImageSource,
} from "@lib/cms/icon-response";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const SUPPORTED_MANIFEST_SCREENSHOT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function normalizeScreenshotKind(value: string | null): "wide" | "narrow" {
  const normalized = value?.trim().toLowerCase();
  return normalized === "narrow" || normalized === "screenshot-narrow" ? "narrow" : "wide";
}

function fallbackScreenshotPath(kind: "wide" | "narrow"): string {
  return kind === "wide"
    ? "/manifest-screenshot-wide.png"
    : "/manifest-screenshot-narrow.png";
}

function redirectToFallbackScreenshot(request: NextRequest, kind: "wide" | "narrow"): Response {
  return new Response(null, {
    status: 302,
    headers: {
      "Cache-Control": "public, max-age=300, stale-while-revalidate=86400",
      Location: new URL(fallbackScreenshotPath(kind), request.url).toString(),
    },
  });
}

export async function GET(request: NextRequest): Promise<Response> {
  const kind = normalizeScreenshotKind(request.nextUrl.searchParams.get("kind"));
  const slug = normalizeCmsContentSlug(request.nextUrl.searchParams.get("slug"));
  const content = await fetchAppShellContent({ slug });
  const source =
    kind === "wide"
      ? content.headManifestScreenshotWideUrl
      : content.headManifestScreenshotNarrowUrl;
  const mimeType = imageMimeTypeFromSource(source);
  const isSupportedSource =
    typeof source === "string"
    && source.trim().length > 0
    && (!mimeType || SUPPORTED_MANIFEST_SCREENSHOT_TYPES.has(mimeType));

  if (!isSupportedSource) {
    return redirectToFallbackScreenshot(request, kind);
  }

  return respondWithCmsImageSource(request, source, {
    notConfiguredMessage: "CMS manifest screenshot is not configured.",
  });
}
