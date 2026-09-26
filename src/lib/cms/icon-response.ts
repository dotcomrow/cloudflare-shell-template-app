import type { AppShellContent } from "@lib/cms/directus/types";

export type CmsIconKind =
  | "icon"
  | "shortcut"
  | "apple"
  | "mask"
  | "icon-svg"
  | "icon-16"
  | "icon-32"
  | "icon-180"
  | "icon-192"
  | "icon-512";

const DEFAULT_ICON_CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=86400";
const SVG_TEXT_DECODER = new TextDecoder();
const PNG_HEADER_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function uint8ArrayToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function baseContentType(value: string | undefined): string | undefined {
  return value?.split(";", 1)[0]?.trim().toLowerCase() || undefined;
}

export function isDataImageUrl(value: string | undefined): boolean {
  return /^data:image\/[a-z0-9.+-]+[;,]/i.test(value ?? "");
}

function encodeDataUrlPayload(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function normalizeDataImageUrl(value: string | undefined): string | undefined {
  const source = asNonEmptyString(value);
  if (!source || !isDataImageUrl(source)) {
    return source;
  }

  const commaIndex = source.indexOf(",");
  if (commaIndex < 0) {
    return undefined;
  }

  const metadata = source.slice(5, commaIndex);
  const rawPayload = source.slice(commaIndex + 1);
  const parts = metadata.split(";").map((part) => part.trim()).filter(Boolean);
  const mediaType = (parts[0] || "text/plain").toLowerCase();
  if (!mediaType.startsWith("image/")) {
    return undefined;
  }

  const metadataFlags = parts.slice(1);
  const isBase64 = metadataFlags.some((part) => part.toLowerCase() === "base64");
  if (isBase64) {
    const normalizedFlags = metadataFlags.filter((part) => part.toLowerCase() !== "utf8");
    return `data:${[mediaType, ...normalizedFlags].join(";")},${rawPayload.replace(/\s+/g, "")}`;
  }

  let textPayload = rawPayload;
  try {
    textPayload = decodeURIComponent(rawPayload);
  } catch {
    textPayload = rawPayload;
  }

  const normalizedFlags = metadataFlags.filter((part) => {
    const normalized = part.toLowerCase();
    return normalized !== "utf8" && normalized !== "base64";
  });
  const hasCharset = normalizedFlags.some((part) => part.toLowerCase().startsWith("charset="));
  if (mediaType === "image/svg+xml" && !hasCharset) {
    normalizedFlags.unshift("charset=utf-8");
  }

  return `data:${[mediaType, ...normalizedFlags].join(";")},${encodeDataUrlPayload(textPayload)}`;
}

export function imageMimeTypeFromSource(value: string | undefined): string | undefined {
  const source = asNonEmptyString(value);
  if (!source) return undefined;

  const dataMatch = source.match(/^data:(image\/[a-z0-9.+-]+)[;,]/i);
  if (dataMatch?.[1]) {
    return dataMatch[1].toLowerCase();
  }

  let pathname = source;
  try {
    pathname = new URL(source, "https://cms.local").pathname;
  } catch {
    pathname = source.split(/[?#]/, 1)[0] ?? source;
  }

  const lowerPath = pathname.toLowerCase();
  if (lowerPath.endsWith(".png")) return "image/png";
  if (lowerPath.endsWith(".webp")) return "image/webp";
  if (lowerPath.endsWith(".jpg") || lowerPath.endsWith(".jpeg")) return "image/jpeg";
  if (lowerPath.endsWith(".svg")) return "image/svg+xml";
  if (lowerPath.endsWith(".ico")) return "image/x-icon";
  return undefined;
}

export function isSvgImageSource(value: string | undefined): boolean {
  return imageMimeTypeFromSource(value) === "image/svg+xml";
}

type SvgSize = number | { width: number; height: number };

function normalizeSvgSize(size: SvgSize | undefined): { width: number; height: number } | undefined {
  if (!size) return undefined;
  if (typeof size === "number") {
    return { width: size, height: size };
  }
  return size;
}

function setOrAddSvgAttribute(attributes: string, name: "width" | "height", value: number): string {
  const pattern = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, "i");
  if (pattern.test(attributes)) {
    return attributes.replace(pattern, ` ${name}="${value}"`);
  }
  return `${attributes} ${name}="${value}"`;
}

function setSvgRootDimensions(svg: string, size: SvgSize | undefined): string {
  const normalizedSize = normalizeSvgSize(size);
  if (!normalizedSize) return svg;

  return svg.replace(/<svg\b([^>]*)>/i, (_match, attributes: string) => {
    const withWidth = setOrAddSvgAttribute(attributes, "width", normalizedSize.width);
    const withHeight = setOrAddSvgAttribute(withWidth, "height", normalizedSize.height);
    return `<svg${withHeight}>`;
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

function buildFallbackCmsIconSvg(content: AppShellContent): string {
  const accentColor = normalizeSvgColor(content.headThemeColor, "#326CE5");
  const backgroundColor = normalizeSvgColor(content.headThemeColor, "#0f1d2f");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">`
    + `<rect width="512" height="512" rx="112" fill="${backgroundColor}"/>`
    + `<path d="M256 86 378 156v140L256 426 134 296V156z" fill="none" stroke="${accentColor}" stroke-width="34" stroke-linejoin="round"/>`
    + `<circle cx="256" cy="232" r="48" fill="none" stroke="#ffffff" stroke-width="28"/>`
    + `<path d="M196 326c38 30 82 30 120 0" fill="none" stroke="#ffffff" stroke-width="28" stroke-linecap="round"/>`
    + `</svg>`;
}

export function deriveSizedCmsIconUrl(url: string | undefined, size: number): string | undefined {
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

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodeDataImageUrl(value: string): { body: Uint8Array; contentType: string } | null {
  const commaIndex = value.indexOf(",");
  if (!value.toLowerCase().startsWith("data:") || commaIndex < 0) {
    return null;
  }

  const metadata = value.slice(5, commaIndex);
  const rawPayload = value.slice(commaIndex + 1);
  const parts = metadata.split(";").map((part) => part.trim()).filter(Boolean);
  const mediaType = (parts[0] || "text/plain").toLowerCase();
  if (!mediaType.startsWith("image/")) {
    return null;
  }

  const isBase64 = parts.some((part) => part.toLowerCase() === "base64");
  if (isBase64) {
    return {
      body: decodeBase64(rawPayload),
      contentType: mediaType,
    };
  }

  let textPayload = rawPayload;
  try {
    textPayload = decodeURIComponent(rawPayload);
  } catch {
    textPayload = rawPayload;
  }

  const contentType =
    mediaType === "image/svg+xml" ? "image/svg+xml; charset=utf-8" : mediaType;
  return {
    body: new TextEncoder().encode(textPayload),
    contentType,
  };
}

function imageResponse(body: Uint8Array, contentType: string): Response {
  return new Response(uint8ArrayToArrayBuffer(body), {
    status: 200,
    headers: {
      "Cache-Control": DEFAULT_ICON_CACHE_CONTROL,
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function isPngBytes(body: Uint8Array): boolean {
  return PNG_HEADER_BYTES.every((byte, index) => body[index] === byte);
}

function decodeSvgBody(body: Uint8Array, contentType: string | undefined): string | undefined {
  const preview = SVG_TEXT_DECODER.decode(body.slice(0, 512));
  const looksLikeSvg = /^\s*(?:<\?xml\b[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg\b/i.test(preview);
  if (baseContentType(contentType) !== "image/svg+xml" && !looksLikeSvg) {
    return undefined;
  }
  return SVG_TEXT_DECODER.decode(body);
}

type LoadedImageSource = {
  body: Uint8Array;
  contentType: string;
};

async function loadCmsImageSource(
  request: Request,
  source: string | undefined,
  fallbackSvg?: string,
): Promise<LoadedImageSource | null> {
  const imageUrl = asNonEmptyString(source)
    ?? (fallbackSvg
      ? `data:image/svg+xml;charset=utf-8,${encodeDataUrlPayload(fallbackSvg)}`
      : undefined);

  if (!imageUrl) {
    return null;
  }

  const normalizedDataUrl = normalizeDataImageUrl(imageUrl);
  if (normalizedDataUrl && isDataImageUrl(normalizedDataUrl)) {
    const decoded = decodeDataImageUrl(normalizedDataUrl);
    if (!decoded) {
      return null;
    }
    return {
      body: decoded.body,
      contentType: decoded.contentType,
    };
  }

  if (!imageUrl.startsWith("/") && !/^https?:\/\//i.test(imageUrl)) {
    return null;
  }

  const response = await fetch(new URL(imageUrl, request.url), {
    headers: {
      Accept: "image/svg+xml,image/png,image/webp,image/*;q=0.8",
    },
    redirect: "follow",
  });

  if (!response.ok) {
    return null;
  }

  const inferredContentType =
    baseContentType(response.headers.get("Content-Type") ?? undefined)
    ?? imageMimeTypeFromSource(imageUrl)
    ?? "application/octet-stream";

  return {
    body: new Uint8Array(await response.arrayBuffer()),
    contentType: inferredContentType,
  };
}

async function renderSvgAsPng(svg: string, size: number): Promise<Uint8Array> {
  const { renderSvgToPng } = await import("./svg-rasterizer");
  return renderSvgToPng(setSvgRootDimensions(svg, size), size);
}

export function selectCmsIconUrl(
  content: AppShellContent,
  kind: CmsIconKind | string,
): string | undefined {
  const baseIcon = asNonEmptyString(content.headIconUrl);
  const svgIcon = asNonEmptyString(content.headIconSvgUrl);
  const icon16 = asNonEmptyString(content.headIcon16Url);
  const icon32 = asNonEmptyString(content.headIcon32Url);
  const icon180 = asNonEmptyString(content.headIcon180Url);
  const icon192 = asNonEmptyString(content.headIcon192Url);
  const icon512 = asNonEmptyString(content.headIcon512Url);
  const appleIcon = asNonEmptyString(content.headAppleTouchIconUrl);
  const shortcutIcon = asNonEmptyString(content.headShortcutIconUrl);
  const maskIcon = asNonEmptyString(content.headMaskIconUrl);

  switch (kind) {
    case "shortcut":
      return shortcutIcon ?? baseIcon ?? svgIcon ?? icon32 ?? icon16 ?? icon192 ?? icon512;
    case "apple":
      return appleIcon ?? icon180 ?? deriveSizedCmsIconUrl(baseIcon, 180) ?? icon192 ?? icon512 ?? svgIcon;
    case "mask":
      return maskIcon ?? svgIcon ?? baseIcon ?? icon32 ?? icon16;
    case "icon-svg":
      return svgIcon ?? baseIcon ?? icon32 ?? icon16 ?? icon192 ?? icon512;
    case "icon-16":
      return icon16 ?? deriveSizedCmsIconUrl(baseIcon, 16) ?? svgIcon ?? icon32 ?? icon192 ?? icon512;
    case "icon-32":
      return icon32 ?? deriveSizedCmsIconUrl(baseIcon, 32) ?? svgIcon ?? icon16 ?? icon192 ?? icon512;
    case "icon-180":
      return icon180 ?? appleIcon ?? deriveSizedCmsIconUrl(baseIcon, 180) ?? icon192 ?? icon512 ?? svgIcon;
    case "icon-192":
      return icon192 ?? deriveSizedCmsIconUrl(baseIcon, 192) ?? svgIcon ?? icon512 ?? icon32 ?? icon16;
    case "icon-512":
      return icon512 ?? deriveSizedCmsIconUrl(baseIcon, 512) ?? svgIcon ?? icon192 ?? icon32 ?? icon16;
    case "icon":
    default:
      return baseIcon ?? svgIcon ?? icon32 ?? icon16 ?? icon192 ?? icon512 ?? appleIcon;
  }
}

export function cmsIconRouteUrl(
  kind: CmsIconKind,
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
  return `/api/cms/icon?${params.toString()}`;
}

export function respondWithCmsImageSource(
  request: Request,
  source: string | undefined,
  options: {
    fallbackSvg?: string;
    notConfiguredMessage?: string;
    svgSize?: SvgSize;
  } = {},
): Response {
  const imageUrl = asNonEmptyString(source)
    ?? (options.fallbackSvg
      ? `data:image/svg+xml;charset=utf-8,${encodeDataUrlPayload(options.fallbackSvg)}`
      : undefined);

  if (!imageUrl) {
    return new Response(options.notConfiguredMessage ?? "CMS image is not configured.", {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }

  const normalizedDataUrl = normalizeDataImageUrl(imageUrl);
  if (normalizedDataUrl && isDataImageUrl(normalizedDataUrl)) {
    const decoded = decodeDataImageUrl(normalizedDataUrl);
    if (!decoded) {
      return new Response("CMS image data URL is invalid.", {
        status: 422,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
      });
    }

    const responseBytes = decoded.contentType.toLowerCase().startsWith("image/svg+xml")
      ? new TextEncoder().encode(
        setSvgRootDimensions(new TextDecoder().decode(decoded.body), options.svgSize),
      )
      : decoded.body;
    const responseBody = responseBytes.buffer.slice(
      responseBytes.byteOffset,
      responseBytes.byteOffset + responseBytes.byteLength,
    ) as ArrayBuffer;

    return new Response(responseBody, {
      status: 200,
      headers: {
        "Cache-Control": DEFAULT_ICON_CACHE_CONTROL,
        "Content-Type": decoded.contentType,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (imageUrl.startsWith("/") || /^https?:\/\//i.test(imageUrl)) {
    return Response.redirect(new URL(imageUrl, request.url), 302);
  }

  return new Response("CMS image URL is unsupported.", {
    status: 422,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

function manifestIconSvgSize(kind: CmsIconKind | string): number | undefined {
  switch (kind) {
    case "icon-16":
      return 16;
    case "shortcut":
    case "icon-32":
      return 32;
    case "apple":
    case "icon-180":
      return 180;
    case "icon-192":
      return 192;
    case "icon":
    case "icon-svg":
    case "icon-512":
      return 512;
    default:
      return undefined;
  }
}

function manifestPngIconSize(kind: CmsIconKind | string): number | undefined {
  switch (kind) {
    case "icon-192":
      return 192;
    case "icon-512":
      return 512;
    default:
      return undefined;
  }
}

async function respondWithCmsManifestPngIcon(
  request: Request,
  content: AppShellContent,
  kind: CmsIconKind | string,
  size: number,
): Promise<Response> {
  const iconUrl = selectCmsIconUrl(content, kind);
  const fallbackSvg = buildFallbackCmsIconSvg(content);
  const loaded = await loadCmsImageSource(request, iconUrl, fallbackSvg);

  if (!loaded) {
    return imageResponse(await renderSvgAsPng(fallbackSvg, size), "image/png");
  }

  const contentType = baseContentType(loaded.contentType);
  if (contentType === "image/png" || isPngBytes(loaded.body)) {
    return imageResponse(loaded.body, "image/png");
  }

  const svg = decodeSvgBody(loaded.body, loaded.contentType);
  if (!svg) {
    return imageResponse(await renderSvgAsPng(fallbackSvg, size), "image/png");
  }

  try {
    return imageResponse(await renderSvgAsPng(svg, size), "image/png");
  } catch {
    return imageResponse(await renderSvgAsPng(fallbackSvg, size), "image/png");
  }
}

export async function respondWithCmsIcon(
  request: Request,
  content: AppShellContent,
  kind: CmsIconKind | string,
): Promise<Response> {
  const manifestPngSize = manifestPngIconSize(kind);
  if (manifestPngSize) {
    return respondWithCmsManifestPngIcon(request, content, kind, manifestPngSize);
  }

  const iconUrl = selectCmsIconUrl(content, kind);
  return respondWithCmsImageSource(request, iconUrl, {
    fallbackSvg: buildFallbackCmsIconSvg(content),
    notConfiguredMessage: "CMS icon is not configured.",
    svgSize: manifestIconSvgSize(kind),
  });
}
