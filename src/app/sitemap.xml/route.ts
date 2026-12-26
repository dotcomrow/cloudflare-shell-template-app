import { fetchAppShellPublicPage, fetchAppShellSitemapEntries } from "@lib/cms/directus";
import { listPublicUpdateSitemapEntries } from "@lib/cms/public-cms-updates";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const SITEMAP_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "Content-Type": "application/xml; charset=utf-8",
  Expires: "0",
  Pragma: "no-cache",
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function requestOrigin(request: NextRequest): string {
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const protocol = forwardedProto || request.nextUrl.protocol.replace(/:$/, "") || "https";
  const host = forwardedHost || request.headers.get("host") || request.nextUrl.host;
  return `${protocol}://${host}`.replace(/\/+$/, "");
}

function absoluteUrl(origin: string, path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${normalizedPath}`;
}

export async function GET(request: NextRequest): Promise<Response> {
  const origin = requestOrigin(request);
  const entries = await fetchAppShellSitemapEntries();
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  if (process.env.DIRECTUS_CONTENT_SITE_KEY?.trim() === "external" && byPath.has("/updates")) {
    try {
      if (await fetchAppShellPublicPage("updates/:slug")) {
        for (const entry of await listPublicUpdateSitemapEntries()) {
          if (!byPath.has(entry.path)) byPath.set(entry.path, { ...entry, slug: entry.path.slice(1) });
        }
      }
    } catch {
      console.warn("[sitemap] Published update articles could not be listed.");
    }
  }
  const urls = [...byPath.values()].map((entry) => {
    const loc = entry.canonicalUrl?.startsWith("http")
      ? entry.canonicalUrl
      : absoluteUrl(origin, entry.canonicalUrl ?? entry.path);
    const lastmod = entry.lastModified
      ? `\n    <lastmod>${escapeXml(entry.lastModified)}</lastmod>`
      : "";
    return `  <url>\n    <loc>${escapeXml(loc)}</loc>${lastmod}\n  </url>`;
  });

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");

  return new Response(xml, {
    status: 200,
    headers: SITEMAP_HEADERS,
  });
}
