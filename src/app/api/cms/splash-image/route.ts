import {
  fetchAppShellContent,
  normalizeCmsContentSlug,
} from "@lib/cms/directus";
import { respondWithCmsSplashImage } from "@lib/cms/icon-response";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const MAX_SPLASH_EDGE = 4096;
const MAX_SPLASH_PIXELS = 16_777_216;

function parseDimension(value: string | null): number | undefined {
  if (!value || !/^\d{2,4}$/.test(value)) {
    return undefined;
  }
  const parsed = Number.parseInt(value, 10);
  return parsed >= 64 && parsed <= MAX_SPLASH_EDGE ? parsed : undefined;
}

export async function GET(request: NextRequest): Promise<Response> {
  const width = parseDimension(request.nextUrl.searchParams.get("width"));
  const height = parseDimension(request.nextUrl.searchParams.get("height"));
  if (!width || !height || width * height > MAX_SPLASH_PIXELS) {
    return new Response("Splash image dimensions are invalid or too large.", {
      status: 400,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }

  const slug = normalizeCmsContentSlug(request.nextUrl.searchParams.get("slug"));
  const content = await fetchAppShellContent({ slug });
  return respondWithCmsSplashImage(request, content, { width, height });
}
