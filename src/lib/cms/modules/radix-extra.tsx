"use client";

import { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as AspectRatio from "@radix-ui/react-aspect-ratio";
import * as Avatar from "@radix-ui/react-avatar";
import * as Collapsible from "@radix-ui/react-collapsible";
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as HoverCard from "@radix-ui/react-hover-card";
import * as Label from "@radix-ui/react-label";
import * as Menubar from "@radix-ui/react-menubar";
import * as NavigationMenu from "@radix-ui/react-navigation-menu";
import * as Popover from "@radix-ui/react-popover";
import * as Progress from "@radix-ui/react-progress";
import * as RadioGroup from "@radix-ui/react-radio-group";
import * as ScrollArea from "@radix-ui/react-scroll-area";
import * as Separator from "@radix-ui/react-separator";
import * as Slider from "@radix-ui/react-slider";
import * as Toast from "@radix-ui/react-toast";
import * as Toggle from "@radix-ui/react-toggle";
import * as ToggleGroup from "@radix-ui/react-toggle-group";
import * as Toolbar from "@radix-ui/react-toolbar";
import * as Tooltip from "@radix-ui/react-tooltip";
import { createRoot } from "react-dom/client";
import { normalizeImageSource } from "../directus/assets";
import type { CmsModuleDefinition, CmsModuleProps } from "./contract";
import { normalizeModuleProps } from "./contract";

type BasicOption = { label: string; value: string; description?: string };
type MenuSection = { label: string; items: BasicOption[] };

const surfaceStyle: CSSProperties = {
  width: "100%",
  maxWidth: "34rem",
  display: "grid",
  gap: "0.5rem",
  padding: "0.75rem",
  border: "1px solid var(--cms-ui-border)",
  borderRadius: "0.625rem",
  background: "var(--cms-ui-surface)",
  color: "var(--cms-ui-text)",
};

const inlineButtonStyle: CSSProperties = {
  all: "unset",
  boxSizing: "border-box",
  border: "1px solid var(--cms-ui-border)",
  background: "var(--cms-ui-elevated)",
  color: "var(--cms-ui-text)",
  borderRadius: "0.45rem",
  padding: "0.4rem 0.65rem",
  fontSize: "0.85rem",
  cursor: "pointer",
};

const triggerButtonStyle: CSSProperties = {
  ...inlineButtonStyle,
  width: "fit-content",
};

const menuContentStyle: CSSProperties = {
  border: "1px solid var(--cms-ui-border)",
  borderRadius: "0.5rem",
  background: "var(--cms-ui-surface)",
  boxShadow: "0 12px 36px rgba(15, 23, 42, 0.24)",
  padding: "0.3rem",
  minWidth: "12rem",
  zIndex: 2147483647,
};

const menuItemStyle: CSSProperties = {
  all: "unset",
  boxSizing: "border-box",
  display: "flex",
  width: "100%",
  alignItems: "center",
  borderRadius: "0.375rem",
  padding: "0.4rem 0.55rem",
  color: "var(--cms-ui-text)",
  cursor: "pointer",
  fontSize: "0.85rem",
};

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(2, 6, 23, 0.45)",
  zIndex: 2147483646,
};

const modalStyle: CSSProperties = {
  position: "fixed",
  top: "50%",
  left: "50%",
  transform: "translate(-50%, -50%)",
  width: "min(30rem, calc(100vw - 1.5rem))",
  display: "grid",
  gap: "0.6rem",
  border: "1px solid var(--cms-ui-border)",
  background: "var(--cms-ui-surface)",
  color: "var(--cms-ui-text)",
  borderRadius: "0.65rem",
  boxShadow: "0 18px 46px rgba(15, 23, 42, 0.28)",
  padding: "0.85rem",
  zIndex: 2147483647,
};

const popoverStyle: CSSProperties = {
  border: "1px solid var(--cms-ui-border)",
  background: "var(--cms-ui-surface)",
  borderRadius: "0.55rem",
  boxShadow: "0 12px 34px rgba(15, 23, 42, 0.2)",
  padding: "0.6rem",
  zIndex: 2147483647,
  maxWidth: "20rem",
};

function asString(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return "";
}

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) {
      return true;
    }
    if (["0", "false", "no", "off"].includes(normalized)) {
      return false;
    }
  }
  return fallback;
}

function toOption(value: unknown): BasicOption | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const label = asString(candidate.label).trim();
  const optionValue = asString(candidate.value).trim();
  if (!label || !optionValue) {
    return null;
  }
  const description = asString(candidate.description).trim();
  return {
    label,
    value: optionValue,
    description: description || undefined,
  };
}

function toOptions(value: unknown, fallback: BasicOption[]): BasicOption[] {
  if (!Array.isArray(value)) {
    return fallback;
  }
  const parsed = value.map(toOption).filter((item): item is BasicOption => item !== null);
  return parsed.length > 0 ? parsed : fallback;
}

function toSections(value: unknown, fallback: MenuSection[]): MenuSection[] {
  if (!Array.isArray(value)) {
    return fallback;
  }
  const parsed = value
    .map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        return null;
      }
      const candidate = entry as Record<string, unknown>;
      const label = asString(candidate.label).trim();
      const items = toOptions(candidate.items, []);
      if (!label || items.length === 0) {
        return null;
      }
      return { label, items };
    })
    .filter((item): item is MenuSection => item !== null);

  return parsed.length > 0 ? parsed : fallback;
}

function defineModule<P extends CmsModuleProps>(params: {
  moduleKey: string;
  componentType: string;
  resolveProps: (rawProps: unknown) => P;
  render: (props: P) => ReactElement;
}): CmsModuleDefinition {
  return {
    moduleKey: params.moduleKey,
    version: "1.0.0",
    provider: "radix",
    componentType: params.componentType,
    supportsAsyncConfig: true,
    resolveProps: (rawProps: unknown): CmsModuleProps => params.resolveProps(rawProps),
    mount: (context) => {
      const root = createRoot(context.element);
      const props = params.resolveProps(context.props);
      root.render(params.render(props));
      return () => {
        root.unmount();
      };
    },
  };
}

type RadixAlertDialogProps = {
  triggerLabel: string;
  title: string;
  description: string;
  cancelLabel: string;
  actionLabel: string;
};

function resolveAlertDialogProps(rawProps: unknown): RadixAlertDialogProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    triggerLabel: asString(parsed.triggerLabel).trim() || "Delete Item",
    title: asString(parsed.title).trim() || "Confirm action",
    description:
      asString(parsed.description).trim() ||
      "This action cannot be undone. Please confirm you want to continue.",
    cancelLabel: asString(parsed.cancelLabel).trim() || "Cancel",
    actionLabel: asString(parsed.actionLabel).trim() || "Confirm",
  };
}

function RadixAlertDialogWidget({ props }: { props: RadixAlertDialogProps }) {
  return (
    <section style={surfaceStyle}>
      <AlertDialog.Root>
        <AlertDialog.Trigger asChild>
          <button style={triggerButtonStyle}>{props.triggerLabel}</button>
        </AlertDialog.Trigger>
        <AlertDialog.Portal>
          <AlertDialog.Overlay style={overlayStyle} />
          <AlertDialog.Content style={modalStyle}>
            <AlertDialog.Title style={{ fontWeight: 700 }}>{props.title}</AlertDialog.Title>
            <AlertDialog.Description style={{ color: "var(--cms-ui-muted)", margin: 0 }}>
              {props.description}
            </AlertDialog.Description>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
              <AlertDialog.Cancel asChild>
                <button style={inlineButtonStyle}>{props.cancelLabel}</button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <button
                  style={{
                    ...inlineButtonStyle,
                    borderColor: "var(--cms-ui-accent)",
                    background: "var(--cms-ui-accent)",
                    color: "#ffffff",
                  }}
                >
                  {props.actionLabel}
                </button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </section>
  );
}

type RadixAspectRatioProps = {
  ratio: number;
  imageUrl: string;
  alt: string;
  caption: string;
};

function resolveAspectRatioProps(rawProps: unknown): RadixAspectRatioProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    ratio: Math.max(0.25, Math.min(4, asNumber(parsed.ratio, 16 / 9))),
    imageUrl:
      asString(parsed.imageUrl).trim() ||
      "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=1200",
    alt: asString(parsed.alt).trim() || "Decorative scene",
    caption: asString(parsed.caption).trim() || "Responsive aspect ratio media",
  };
}

function RadixAspectRatioWidget({ props }: { props: RadixAspectRatioProps }) {
  return (
    <section style={surfaceStyle}>
      <AspectRatio.Root ratio={props.ratio} style={{ borderRadius: "0.5rem", overflow: "hidden" }}>
        <img
          src={props.imageUrl}
          alt={props.alt}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
          loading="lazy"
        />
      </AspectRatio.Root>
      <p style={{ margin: 0, color: "var(--cms-ui-muted)", fontSize: "0.82rem" }}>{props.caption}</p>
    </section>
  );
}

type RadixImageProps = {
  imageUrl: string;
  alt: string;
  caption: string;
  objectFit: "cover" | "contain" | "fill";
  loading: "lazy" | "eager";
  width: number;
  height: number;
};

function resolveImageProps(rawProps: unknown): RadixImageProps {
  const parsed = normalizeModuleProps(rawProps);
  const objectFit = asString(parsed.objectFit).trim().toLowerCase();
  const loading = asString(parsed.loading).trim().toLowerCase();
  return {
    imageUrl:
      asString(parsed.imageUrl).trim() ||
      asString(parsed.src).trim() ||
      "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=1200",
    alt: asString(parsed.alt).trim() || "CMS image",
    caption: asString(parsed.caption).trim(),
    objectFit:
      objectFit === "contain" || objectFit === "fill" || objectFit === "cover"
        ? objectFit
        : "cover",
    loading: loading === "eager" ? "eager" : "lazy",
    width: Math.max(64, Math.min(1920, Math.round(asNumber(parsed.width, 1200)))),
    height: Math.max(64, Math.min(1920, Math.round(asNumber(parsed.height, 675)))),
  };
}

function RadixImageWidget({ props }: { props: RadixImageProps }) {
  return (
    <section style={surfaceStyle}>
      <figure style={{ margin: 0, display: "grid", gap: "0.35rem" }}>
        <img
          src={props.imageUrl}
          alt={props.alt}
          loading={props.loading}
          width={props.width}
          height={props.height}
          style={{
            width: "100%",
            maxWidth: "100%",
            height: "auto",
            objectFit: props.objectFit,
            borderRadius: "0.5rem",
            border: "1px solid var(--cms-ui-border)",
            background: "var(--cms-ui-elevated)",
          }}
        />
        {props.caption ? (
          <figcaption style={{ margin: 0, color: "var(--cms-ui-muted)", fontSize: "0.82rem" }}>
            {props.caption}
          </figcaption>
        ) : null}
      </figure>
    </section>
  );
}

type RadixMediaKind = "auto" | "image" | "video" | "audio" | "file";

type RadixMediaProps = {
  mediaType: RadixMediaKind;
  mediaUrl: string;
  posterUrl: string;
  alt: string;
  caption: string;
  objectFit: "cover" | "contain" | "fill";
  loading: "lazy" | "eager";
  controls: boolean;
  autoplay: boolean;
  loop: boolean;
  muted: boolean;
  width: number;
  height: number;
  openInNewTab: boolean;
  linkLabel: string;
};

type AdaptivePreviewKind = "video" | "image" | "audio" | "none";

function mediaKindFromContentType(
  contentType: string | null | undefined,
): Exclude<RadixMediaKind, "auto"> | null {
  const normalized = (contentType ?? "").trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  if (normalized.startsWith("image/")) {
    return "image";
  }
  if (normalized.startsWith("video/")) {
    return "video";
  }
  if (normalized.startsWith("audio/")) {
    return "audio";
  }
  return "file";
}

function bytesStartWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) {
    return false;
  }
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) {
      return false;
    }
  }
  return true;
}

function asciiFromBytes(bytes: Uint8Array, start: number, end: number): string {
  if (start < 0 || end > bytes.length || start >= end) {
    return "";
  }
  let out = "";
  for (let index = start; index < end; index += 1) {
    out += String.fromCharCode(bytes[index]);
  }
  return out;
}

function mediaKindFromBytes(bytes: Uint8Array): Exclude<RadixMediaKind, "auto"> | null {
  if (bytes.length === 0) {
    return null;
  }

  if (bytesStartWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image"; // PNG
  }
  if (bytesStartWith(bytes, [0xff, 0xd8, 0xff])) {
    return "image"; // JPEG
  }
  if (asciiFromBytes(bytes, 0, 4) === "GIF8") {
    return "image"; // GIF
  }
  if (asciiFromBytes(bytes, 0, 4) === "RIFF" && asciiFromBytes(bytes, 8, 12) === "WEBP") {
    return "image"; // WebP
  }
  if (asciiFromBytes(bytes, 0, 4) === "RIFF" && asciiFromBytes(bytes, 8, 12) === "WAVE") {
    return "audio"; // WAV
  }
  if (asciiFromBytes(bytes, 0, 4) === "fLaC") {
    return "audio"; // FLAC
  }
  if (asciiFromBytes(bytes, 0, 4) === "OggS") {
    return "audio"; // OGG container (default to audio for safer fallback)
  }
  if (asciiFromBytes(bytes, 0, 3) === "ID3") {
    return "audio"; // MP3 with ID3
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return "audio"; // MP3 frame sync
  }
  if (bytes.length >= 12 && asciiFromBytes(bytes, 4, 8) === "ftyp") {
    const brand = asciiFromBytes(bytes, 8, 12).toLowerCase();
    if (brand.startsWith("m4a") || brand.startsWith("m4b")) {
      return "audio";
    }
    return "video"; // mp4/mov/isob/qt
  }
  if (bytesStartWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    return "video"; // WebM/MKV (EBML)
  }

  return null;
}

function inferMediaKind(mediaUrl: string): Exclude<RadixMediaKind, "auto"> {
  const normalized = mediaUrl.trim().toLowerCase();
  if (!normalized) {
    return "file";
  }
  if (normalized.startsWith("data:video/")) {
    return "video";
  }
  if (normalized.startsWith("data:audio/")) {
    return "audio";
  }
  if (
    normalized.startsWith("data:image/") ||
    /\.(png|jpe?g|gif|webp|avif|bmp|svg)(?:[?#]|$)/.test(normalized)
  ) {
    return "image";
  }
  if (/\.(mp4|webm|ogg|mov|m4v|m3u8)(?:[?#]|$)/.test(normalized)) {
    return "video";
  }
  if (/\.(mp3|wav|ogg|m4a|aac|flac)(?:[?#]|$)/.test(normalized)) {
    return "audio";
  }
  return "file";
}

function shouldAutoResolveMediaType(mediaType: RadixMediaKind, mediaUrl: string): boolean {
  if (mediaType === "auto") {
    return true;
  }
  if (mediaType !== "file") {
    return false;
  }
  const normalized = mediaUrl.trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  if (
    normalized.startsWith("/assets/") ||
    normalized.includes("/assets/") ||
    normalized.startsWith("data:image/") ||
    normalized.startsWith("data:video/") ||
    normalized.startsWith("data:audio/")
  ) {
    return true;
  }
  return (
    /\.(png|jpe?g|gif|webp|avif|bmp|svg|mp4|webm|ogg|mov|m4v|m3u8|mp3|wav|m4a|aac|flac)(?:[?#]|$)/.test(
      normalized,
    )
  );
}

function isAssetLikeUrl(mediaUrl: string): boolean {
  const normalized = mediaUrl.trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  return (
    normalized.startsWith("/assets/") ||
    normalized.includes("/assets/") ||
    normalized.startsWith("data:image/") ||
    normalized.startsWith("data:video/") ||
    normalized.startsWith("data:audio/")
  );
}

function resolveMediaProps(rawProps: unknown): RadixMediaProps {
  const parsed = normalizeModuleProps(rawProps);
  const mediaType = asString(parsed.mediaType).trim().toLowerCase();
  const objectFit = asString(parsed.objectFit).trim().toLowerCase();
  const loading = asString(parsed.loading).trim().toLowerCase();
  const rawMediaUrl =
    asString(parsed.mediaUrl).trim() ||
    asString(parsed.imageUrl).trim() ||
    asString(parsed.src).trim() ||
    "";
  const rawPosterUrl =
    asString(parsed.posterUrl).trim() ||
    asString(parsed.poster).trim() ||
    "";

  const mediaUrl = normalizeImageSource(rawMediaUrl) ?? rawMediaUrl;
  const posterUrl = normalizeImageSource(rawPosterUrl) ?? rawPosterUrl;

  return {
    mediaType:
      mediaType === "image" || mediaType === "video" || mediaType === "audio" || mediaType === "file"
        ? mediaType
        : "auto",
    mediaUrl,
    posterUrl,
    alt: asString(parsed.alt).trim() || "Media",
    caption: asString(parsed.caption).trim(),
    objectFit:
      objectFit === "contain" || objectFit === "fill" || objectFit === "cover"
        ? objectFit
        : "cover",
    loading: loading === "eager" ? "eager" : "lazy",
    controls: asBoolean(parsed.controls, true),
    autoplay: asBoolean(parsed.autoplay, false),
    loop: asBoolean(parsed.loop, false),
    muted: asBoolean(parsed.muted, false),
    width: Math.max(64, Math.min(1920, Math.round(asNumber(parsed.width, 1200)))),
    height: Math.max(64, Math.min(1920, Math.round(asNumber(parsed.height, 675)))),
    openInNewTab: asBoolean(parsed.openInNewTab, true),
    linkLabel: asString(parsed.linkLabel).trim() || "Open media",
  };
}

function RadixMediaWidget({ props }: { props: RadixMediaProps }) {
  const inferredFromUrl = useMemo(() => inferMediaKind(props.mediaUrl), [props.mediaUrl]);
  const autoDetectionEnabled = useMemo(
    () => shouldAutoResolveMediaType(props.mediaType, props.mediaUrl),
    [props.mediaType, props.mediaUrl],
  );
  const [autoResolvedType, setAutoResolvedType] =
    useState<Exclude<RadixMediaKind, "auto">>(inferredFromUrl);
  const [adaptivePreviewKind, setAdaptivePreviewKind] = useState<AdaptivePreviewKind>("video");

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    const applyIfPresent = async (
      responsePromise: Promise<Response>,
    ): Promise<Exclude<RadixMediaKind, "auto"> | null> => {
      let response: Response | null = null;
      try {
        response = await responsePromise;
        const kind = mediaKindFromContentType(response.headers.get("content-type"));
        if (kind) {
          return kind;
        }
      } catch {
        return null;
      } finally {
        response?.body?.cancel().catch(() => undefined);
      }
      return null;
    };

    const probe = async (): Promise<void> => {
      setAutoResolvedType(inferredFromUrl);
      if (!autoDetectionEnabled || !props.mediaUrl || inferredFromUrl !== "file") {
        return;
      }

      const fromHead = await applyIfPresent(
        fetch(props.mediaUrl, {
          method: "HEAD",
          cache: "no-store",
          redirect: "follow",
          signal: controller.signal,
        }),
      );
      if (!cancelled && fromHead) {
        setAutoResolvedType(fromHead);
        return;
      }

      const fromGet = await applyIfPresent(
        fetch(props.mediaUrl, {
          method: "GET",
          cache: "no-store",
          redirect: "follow",
          signal: controller.signal,
          headers: {
            range: "bytes=0-0",
          },
        }),
      );
      if (!cancelled && fromGet) {
        setAutoResolvedType(fromGet);
        return;
      }

      try {
        const sniffResponse = await fetch(props.mediaUrl, {
          method: "GET",
          cache: "no-store",
          redirect: "follow",
          signal: controller.signal,
          headers: {
            range: "bytes=0-1023",
          },
        });
        if (!cancelled && sniffResponse.ok) {
          const buffer = await sniffResponse.arrayBuffer();
          const detected = mediaKindFromBytes(new Uint8Array(buffer));
          if (detected) {
            setAutoResolvedType(detected);
          }
        }
      } catch {
        // Leave existing fallback type in place.
      }
    };

    probe().catch(() => undefined);
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [autoDetectionEnabled, inferredFromUrl, props.mediaUrl]);

  const effectiveType = autoDetectionEnabled ? autoResolvedType : props.mediaType;
  const assetLikeUrl = useMemo(() => isAssetLikeUrl(props.mediaUrl), [props.mediaUrl]);
  const useAdaptiveAssetPreview = assetLikeUrl && (props.mediaType === "auto" || props.mediaType === "file");

  useEffect(() => {
    if (!useAdaptiveAssetPreview) {
      setAdaptivePreviewKind("none");
      return;
    }
    if (effectiveType === "audio") {
      setAdaptivePreviewKind("audio");
      return;
    }
    // For ambiguous asset URLs, try video first then fall back to image/audio.
    setAdaptivePreviewKind("video");
  }, [effectiveType, props.mediaUrl, useAdaptiveAssetPreview]);

  return (
    <section style={surfaceStyle}>
      {props.mediaUrl ? (
        <figure style={{ margin: 0, display: "grid", gap: "0.4rem" }}>
          {!useAdaptiveAssetPreview && effectiveType === "image" ? (
            <img
              src={props.mediaUrl}
              alt={props.alt}
              loading={props.loading}
              width={props.width}
              height={props.height}
              style={{
                width: "100%",
                maxWidth: "100%",
                height: "auto",
                objectFit: props.objectFit,
                borderRadius: "0.5rem",
                border: "1px solid var(--cms-ui-border)",
                background: "var(--cms-ui-elevated)",
              }}
            />
          ) : null}
          {!useAdaptiveAssetPreview && effectiveType === "video" ? (
            <video
              src={props.mediaUrl}
              poster={props.posterUrl || undefined}
              controls={props.controls}
              autoPlay={props.autoplay}
              muted={props.muted}
              loop={props.loop}
              playsInline
              style={{
                width: "100%",
                maxWidth: "100%",
                height: "auto",
                borderRadius: "0.5rem",
                border: "1px solid var(--cms-ui-border)",
                background: "var(--cms-ui-elevated)",
                objectFit: props.objectFit,
              }}
            />
          ) : null}
          {!useAdaptiveAssetPreview && effectiveType === "audio" ? (
            <audio
              src={props.mediaUrl}
              controls={props.controls}
              autoPlay={props.autoplay}
              muted={props.muted}
              loop={props.loop}
              style={{ width: "100%" }}
            />
          ) : null}
          {useAdaptiveAssetPreview ? (
            <>
              {adaptivePreviewKind === "video" ? (
                <video
                  src={props.mediaUrl}
                  poster={props.posterUrl || undefined}
                  controls={props.controls}
                  autoPlay={props.autoplay}
                  muted={props.muted}
                  loop={props.loop}
                  preload="metadata"
                  playsInline
                  onError={() => setAdaptivePreviewKind("image")}
                  style={{
                    width: "100%",
                    maxWidth: "100%",
                    height: "auto",
                    borderRadius: "0.5rem",
                    border: "1px solid var(--cms-ui-border)",
                    background: "var(--cms-ui-elevated)",
                    objectFit: props.objectFit,
                  }}
                />
              ) : null}
              {adaptivePreviewKind === "image" ? (
                <img
                  src={props.mediaUrl}
                  alt={props.alt}
                  loading={props.loading}
                  width={props.width}
                  height={props.height}
                  onError={() => setAdaptivePreviewKind("audio")}
                  style={{
                    width: "100%",
                    maxWidth: "100%",
                    height: "auto",
                    objectFit: props.objectFit,
                    borderRadius: "0.5rem",
                    border: "1px solid var(--cms-ui-border)",
                    background: "var(--cms-ui-elevated)",
                  }}
                />
              ) : null}
              {adaptivePreviewKind === "audio" ? (
                <audio
                  src={props.mediaUrl}
                  controls={props.controls}
                  autoPlay={props.autoplay}
                  muted={props.muted}
                  loop={props.loop}
                  onError={() => setAdaptivePreviewKind("none")}
                  style={{ width: "100%" }}
                />
              ) : null}
              <a
                href={props.mediaUrl}
                target={props.openInNewTab ? "_blank" : undefined}
                rel={props.openInNewTab ? "noopener noreferrer" : undefined}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.4rem",
                  border: "1px solid var(--cms-ui-border)",
                  borderRadius: "0.45rem",
                  padding: "0.45rem 0.65rem",
                  color: "var(--cms-ui-text)",
                  textDecoration: "none",
                  width: "fit-content",
                }}
              >
                {props.linkLabel}
              </a>
            </>
          ) : null}
          {!useAdaptiveAssetPreview && effectiveType === "file" ? (
            <a
              href={props.mediaUrl}
              target={props.openInNewTab ? "_blank" : undefined}
              rel={props.openInNewTab ? "noopener noreferrer" : undefined}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.4rem",
                border: "1px solid var(--cms-ui-border)",
                borderRadius: "0.45rem",
                padding: "0.45rem 0.65rem",
                color: "var(--cms-ui-text)",
                textDecoration: "none",
                width: "fit-content",
              }}
            >
              {props.linkLabel}
            </a>
          ) : null}
          {props.caption ? (
            <figcaption style={{ margin: 0, color: "var(--cms-ui-muted)", fontSize: "0.82rem" }}>
              {props.caption}
            </figcaption>
          ) : null}
        </figure>
      ) : (
        <p style={{ margin: 0, color: "var(--cms-ui-muted)" }}>
          Add a media URL or choose/upload a Directus file in props.
        </p>
      )}
    </section>
  );
}

type RadixAvatarProps = {
  name: string;
  imageUrl: string;
  fallback: string;
  size: number;
};

function resolveAvatarProps(rawProps: unknown): RadixAvatarProps {
  const parsed = normalizeModuleProps(rawProps);
  const name = asString(parsed.name).trim() || "Suncoast User";
  const fallback = asString(parsed.fallback).trim() || name.slice(0, 2).toUpperCase();
  return {
    name,
    imageUrl: asString(parsed.imageUrl).trim() || "",
    fallback,
    size: Math.min(112, Math.max(28, Math.round(asNumber(parsed.size, 56)))),
  };
}

function RadixAvatarWidget({ props }: { props: RadixAvatarProps }) {
  return (
    <section style={surfaceStyle}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.65rem" }}>
        <Avatar.Root
          style={{
            width: `${props.size}px`,
            height: `${props.size}px`,
            borderRadius: "999px",
            overflow: "hidden",
            border: "1px solid var(--cms-ui-border)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            background: "var(--cms-ui-elevated)",
          }}
        >
          {props.imageUrl ? (
            <Avatar.Image
              src={props.imageUrl}
              alt={props.name}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : null}
          <Avatar.Fallback style={{ fontWeight: 700 }}>{props.fallback}</Avatar.Fallback>
        </Avatar.Root>
        <div>
          <div style={{ fontWeight: 600 }}>{props.name}</div>
          <div style={{ color: "var(--cms-ui-muted)", fontSize: "0.82rem" }}>Profile Avatar</div>
        </div>
      </div>
    </section>
  );
}

type RadixCollapsibleProps = {
  label: string;
  content: string;
  defaultOpen: boolean;
};

function resolveCollapsibleProps(rawProps: unknown): RadixCollapsibleProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    label: asString(parsed.label).trim() || "Collapsible section",
    content:
      asString(parsed.content).trim() ||
      "This content can be collapsed and expanded without changing page structure.",
    defaultOpen: asBoolean(parsed.defaultOpen, false),
  };
}

function RadixCollapsibleWidget({ props }: { props: RadixCollapsibleProps }) {
  const [open, setOpen] = useState(props.defaultOpen);
  return (
    <section style={surfaceStyle}>
      <Collapsible.Root open={open} onOpenChange={setOpen}>
        <Collapsible.Trigger asChild>
          <button style={triggerButtonStyle}>{props.label}</button>
        </Collapsible.Trigger>
        <Collapsible.Content style={{ marginTop: "0.5rem", color: "var(--cms-ui-muted)" }}>
          {props.content}
        </Collapsible.Content>
      </Collapsible.Root>
    </section>
  );
}

type RadixContextMenuProps = {
  triggerLabel: string;
  items: BasicOption[];
};

function resolveContextMenuProps(rawProps: unknown): RadixContextMenuProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    triggerLabel: asString(parsed.triggerLabel).trim() || "Right-click this card",
    items: toOptions(parsed.items, [
      { label: "Open", value: "open" },
      { label: "Rename", value: "rename" },
      { label: "Archive", value: "archive" },
    ]),
  };
}

function RadixContextMenuWidget({ props }: { props: RadixContextMenuProps }) {
  return (
    <section style={surfaceStyle}>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          style={{
            border: "1px dashed var(--cms-ui-border)",
            borderRadius: "0.5rem",
            padding: "0.9rem",
            color: "var(--cms-ui-muted)",
          }}
        >
          {props.triggerLabel}
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content style={menuContentStyle}>
            {props.items.map((item) => (
              <ContextMenu.Item key={item.value} style={menuItemStyle}>
                {item.label}
              </ContextMenu.Item>
            ))}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </section>
  );
}

type RadixDialogProps = {
  triggerLabel: string;
  title: string;
  description: string;
  closeLabel: string;
};

function resolveDialogProps(rawProps: unknown): RadixDialogProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    triggerLabel: asString(parsed.triggerLabel).trim() || "Open dialog",
    title: asString(parsed.title).trim() || "Dialog Title",
    description:
      asString(parsed.description).trim() ||
      "Use this for editor dialogs, forms, and quick actions.",
    closeLabel: asString(parsed.closeLabel).trim() || "Close",
  };
}

function RadixDialogWidget({ props }: { props: RadixDialogProps }) {
  return (
    <section style={surfaceStyle}>
      <Dialog.Root>
        <Dialog.Trigger asChild>
          <button style={triggerButtonStyle}>{props.triggerLabel}</button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay style={overlayStyle} />
          <Dialog.Content style={modalStyle}>
            <Dialog.Title style={{ fontWeight: 700 }}>{props.title}</Dialog.Title>
            <Dialog.Description style={{ margin: 0, color: "var(--cms-ui-muted)" }}>
              {props.description}
            </Dialog.Description>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <Dialog.Close asChild>
                <button style={inlineButtonStyle}>{props.closeLabel}</button>
              </Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}

type RadixDropdownMenuProps = {
  triggerLabel: string;
  items: BasicOption[];
};

function resolveDropdownMenuProps(rawProps: unknown): RadixDropdownMenuProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    triggerLabel: asString(parsed.triggerLabel).trim() || "Open menu",
    items: toOptions(parsed.items, [
      { label: "New Page", value: "new-page" },
      { label: "Duplicate", value: "duplicate" },
      { label: "Delete", value: "delete" },
    ]),
  };
}

function RadixDropdownMenuWidget({ props }: { props: RadixDropdownMenuProps }) {
  return (
    <section style={surfaceStyle}>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button style={triggerButtonStyle}>{props.triggerLabel}</button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content sideOffset={6} style={menuContentStyle}>
            {props.items.map((item) => (
              <DropdownMenu.Item key={item.value} style={menuItemStyle}>
                {item.label}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </section>
  );
}

type RadixHoverCardProps = {
  triggerLabel: string;
  title: string;
  content: string;
};

function resolveHoverCardProps(rawProps: unknown): RadixHoverCardProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    triggerLabel: asString(parsed.triggerLabel).trim() || "Hover for details",
    title: asString(parsed.title).trim() || "Hover Card",
    content: asString(parsed.content).trim() || "Short contextual information in a hover card.",
  };
}

function RadixHoverCardWidget({ props }: { props: RadixHoverCardProps }) {
  return (
    <section style={surfaceStyle}>
      <HoverCard.Root>
        <HoverCard.Trigger asChild>
          <button style={triggerButtonStyle}>{props.triggerLabel}</button>
        </HoverCard.Trigger>
        <HoverCard.Portal>
          <HoverCard.Content sideOffset={8} style={popoverStyle}>
            <div style={{ fontWeight: 700 }}>{props.title}</div>
            <p style={{ margin: "0.3rem 0 0", color: "var(--cms-ui-muted)" }}>{props.content}</p>
          </HoverCard.Content>
        </HoverCard.Portal>
      </HoverCard.Root>
    </section>
  );
}

type RadixLabelProps = {
  label: string;
  placeholder: string;
  value: string;
};

function resolveLabelProps(rawProps: unknown): RadixLabelProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    label: asString(parsed.label).trim() || "Email Address",
    placeholder: asString(parsed.placeholder).trim() || "name@example.com",
    value: asString(parsed.value).trim(),
  };
}

function RadixLabelWidget({ props }: { props: RadixLabelProps }) {
  return (
    <section style={surfaceStyle}>
      <Label.Root htmlFor="cms-radix-label-input" style={{ fontWeight: 600 }}>
        {props.label}
      </Label.Root>
      <input
        id="cms-radix-label-input"
        defaultValue={props.value}
        placeholder={props.placeholder}
        style={{
          width: "100%",
          border: "1px solid var(--cms-ui-border)",
          borderRadius: "0.45rem",
          padding: "0.45rem 0.6rem",
          background: "var(--cms-ui-surface)",
          color: "var(--cms-ui-text)",
        }}
      />
    </section>
  );
}

type RadixMenubarProps = {
  sections: MenuSection[];
};

function resolveMenubarProps(rawProps: unknown): RadixMenubarProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    sections: toSections(parsed.sections, [
      {
        label: "File",
        items: [
          { label: "New", value: "new" },
          { label: "Open", value: "open" },
          { label: "Export", value: "export" },
        ],
      },
      {
        label: "Edit",
        items: [
          { label: "Undo", value: "undo" },
          { label: "Redo", value: "redo" },
        ],
      },
    ]),
  };
}

function RadixMenubarWidget({ props }: { props: RadixMenubarProps }) {
  return (
    <section style={surfaceStyle}>
      <Menubar.Root style={{ display: "inline-flex", gap: "0.35rem" }}>
        {props.sections.map((section) => (
          <Menubar.Menu key={section.label}>
            <Menubar.Trigger style={triggerButtonStyle}>{section.label}</Menubar.Trigger>
            <Menubar.Portal>
              <Menubar.Content sideOffset={6} style={menuContentStyle}>
                {section.items.map((item) => (
                  <Menubar.Item key={item.value} style={menuItemStyle}>
                    {item.label}
                  </Menubar.Item>
                ))}
              </Menubar.Content>
            </Menubar.Portal>
          </Menubar.Menu>
        ))}
      </Menubar.Root>
    </section>
  );
}

type RadixNavigationMenuProps = {
  items: BasicOption[];
};

function resolveNavigationMenuProps(rawProps: unknown): RadixNavigationMenuProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    items: toOptions(parsed.items, [
      { label: "Overview", value: "/overview", description: "Project overview" },
      { label: "Integrations", value: "/integrations", description: "Connected systems" },
      { label: "Settings", value: "/settings", description: "Configuration options" },
    ]),
  };
}

function RadixNavigationMenuWidget({ props }: { props: RadixNavigationMenuProps }) {
  return (
    <section style={surfaceStyle}>
      <NavigationMenu.Root>
        <NavigationMenu.List style={{ display: "flex", gap: "0.4rem", listStyle: "none", padding: 0, margin: 0 }}>
          {props.items.map((item) => (
            <NavigationMenu.Item key={item.value}>
              <NavigationMenu.Link asChild>
                <a
                  href={item.value}
                  style={{
                    display: "inline-flex",
                    border: "1px solid var(--cms-ui-border)",
                    borderRadius: "0.45rem",
                    padding: "0.35rem 0.55rem",
                    color: "var(--cms-ui-text)",
                    textDecoration: "none",
                  }}
                >
                  {item.label}
                </a>
              </NavigationMenu.Link>
            </NavigationMenu.Item>
          ))}
        </NavigationMenu.List>
      </NavigationMenu.Root>
    </section>
  );
}

type RadixPopoverProps = {
  triggerLabel: string;
  title: string;
  content: string;
};

function resolvePopoverProps(rawProps: unknown): RadixPopoverProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    triggerLabel: asString(parsed.triggerLabel).trim() || "Open popover",
    title: asString(parsed.title).trim() || "Popover Title",
    content: asString(parsed.content).trim() || "Use popovers for lightweight contextual controls.",
  };
}

function RadixPopoverWidget({ props }: { props: RadixPopoverProps }) {
  return (
    <section style={surfaceStyle}>
      <Popover.Root>
        <Popover.Trigger asChild>
          <button style={triggerButtonStyle}>{props.triggerLabel}</button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content sideOffset={8} style={popoverStyle}>
            <div style={{ fontWeight: 700 }}>{props.title}</div>
            <p style={{ margin: "0.35rem 0 0", color: "var(--cms-ui-muted)" }}>{props.content}</p>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </section>
  );
}

type RadixProgressProps = {
  label: string;
  value: number;
  max: number;
};

function resolveProgressProps(rawProps: unknown): RadixProgressProps {
  const parsed = normalizeModuleProps(rawProps);
  const max = Math.max(1, asNumber(parsed.max, 100));
  const value = Math.max(0, Math.min(max, asNumber(parsed.value, 45)));
  return {
    label: asString(parsed.label).trim() || "Upload progress",
    value,
    max,
  };
}

function RadixProgressWidget({ props }: { props: RadixProgressProps }) {
  const percentage = Math.round((props.value / props.max) * 100);
  return (
    <section style={surfaceStyle}>
      <p style={{ margin: 0, fontWeight: 600 }}>{props.label}</p>
      <Progress.Root
        value={props.value}
        max={props.max}
        style={{
          width: "100%",
          height: "0.8rem",
          borderRadius: "999px",
          border: "1px solid var(--cms-ui-border)",
          background: "var(--cms-ui-elevated)",
          overflow: "hidden",
        }}
      >
        <Progress.Indicator
          style={{
            width: `${percentage}%`,
            height: "100%",
            background: "var(--cms-ui-accent)",
            transition: "width 180ms ease",
          }}
        />
      </Progress.Root>
      <p style={{ margin: 0, color: "var(--cms-ui-muted)", fontSize: "0.82rem" }}>{percentage}%</p>
    </section>
  );
}

type RadixRadioGroupProps = {
  label: string;
  defaultValue?: string;
  options: BasicOption[];
};

function resolveRadioGroupProps(rawProps: unknown): RadixRadioGroupProps {
  const parsed = normalizeModuleProps(rawProps);
  const options = toOptions(parsed.options, [
    { label: "Starter", value: "starter" },
    { label: "Professional", value: "pro" },
    { label: "Enterprise", value: "enterprise" },
  ]);
  const defaultValue = asString(parsed.defaultValue).trim();
  return {
    label: asString(parsed.label).trim() || "Choose a plan",
    defaultValue: options.some((item) => item.value === defaultValue) ? defaultValue : options[0]?.value,
    options,
  };
}

function RadixRadioGroupWidget({ props }: { props: RadixRadioGroupProps }) {
  const [value, setValue] = useState(props.defaultValue ?? props.options[0]?.value ?? "");
  return (
    <section style={surfaceStyle}>
      <p style={{ margin: 0, fontWeight: 600 }}>{props.label}</p>
      <RadioGroup.Root value={value} onValueChange={setValue} style={{ display: "grid", gap: "0.4rem" }}>
        {props.options.map((option) => (
          <label key={option.value} style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <RadioGroup.Item
              value={option.value}
              style={{
                width: "1rem",
                height: "1rem",
                borderRadius: "999px",
                border: "1px solid var(--cms-ui-border)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <RadioGroup.Indicator
                style={{
                  width: "0.55rem",
                  height: "0.55rem",
                  borderRadius: "999px",
                  background: "var(--cms-ui-accent)",
                }}
              />
            </RadioGroup.Item>
            <span>{option.label}</span>
          </label>
        ))}
      </RadioGroup.Root>
    </section>
  );
}

type RadixScrollAreaProps = {
  label: string;
  height: number;
  items: string[];
};

function resolveScrollAreaProps(rawProps: unknown): RadixScrollAreaProps {
  const parsed = normalizeModuleProps(rawProps);
  const items = Array.isArray(parsed.items)
    ? parsed.items
        .map((item) => asString(item).trim())
        .filter((item) => item.length > 0)
    : [];
  return {
    label: asString(parsed.label).trim() || "Recent activity",
    height: Math.max(120, Math.min(420, Math.round(asNumber(parsed.height, 220)))),
    items:
      items.length > 0
        ? items
        : [
            "Content model updated",
            "Theme package synced",
            "Cache refresh completed",
            "Homepage published",
            "Preview validated",
            "Permissions reconciled",
          ],
  };
}

function RadixScrollAreaWidget({ props }: { props: RadixScrollAreaProps }) {
  return (
    <section style={surfaceStyle}>
      <p style={{ margin: 0, fontWeight: 600 }}>{props.label}</p>
      <ScrollArea.Root
        style={{
          width: "100%",
          height: `${props.height}px`,
          border: "1px solid var(--cms-ui-border)",
          borderRadius: "0.5rem",
          overflow: "hidden",
        }}
      >
        <ScrollArea.Viewport style={{ width: "100%", height: "100%", padding: "0.5rem" }}>
          <ul style={{ margin: 0, paddingLeft: "1rem", display: "grid", gap: "0.45rem" }}>
            {props.items.map((item, idx) => (
              <li key={`${item}-${idx}`}>{item}</li>
            ))}
          </ul>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar orientation="vertical" style={{ width: "0.5rem", background: "var(--cms-ui-elevated)" }}>
          <ScrollArea.Thumb style={{ background: "var(--cms-ui-border)", borderRadius: "999px" }} />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
    </section>
  );
}

type RadixSeparatorProps = {
  label: string;
};

function resolveSeparatorProps(rawProps: unknown): RadixSeparatorProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    label: asString(parsed.label).trim() || "Section Separator",
  };
}

function RadixSeparatorWidget({ props }: { props: RadixSeparatorProps }) {
  return (
    <section style={surfaceStyle}>
      <p style={{ margin: 0, fontWeight: 600 }}>{props.label}</p>
      <Separator.Root
        decorative
        orientation="horizontal"
        style={{ width: "100%", height: "1px", background: "var(--cms-ui-border)" }}
      />
    </section>
  );
}

type RadixSliderProps = {
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
};

function resolveSliderProps(rawProps: unknown): RadixSliderProps {
  const parsed = normalizeModuleProps(rawProps);
  const min = asNumber(parsed.min, 0);
  const max = Math.max(min + 1, asNumber(parsed.max, 100));
  const step = Math.max(1, Math.round(asNumber(parsed.step, 1)));
  const defaultValue = Math.min(max, Math.max(min, asNumber(parsed.defaultValue, 40)));
  return {
    label: asString(parsed.label).trim() || "Volume",
    min,
    max,
    step,
    defaultValue,
  };
}

function RadixSliderWidget({ props }: { props: RadixSliderProps }) {
  const [value, setValue] = useState<number[]>([props.defaultValue]);
  return (
    <section style={surfaceStyle}>
      <p style={{ margin: 0, fontWeight: 600 }}>{props.label}: {Math.round(value[0] ?? props.defaultValue)}</p>
      <Slider.Root
        value={value}
        onValueChange={setValue}
        min={props.min}
        max={props.max}
        step={props.step}
        style={{ position: "relative", display: "flex", alignItems: "center", width: "100%", height: "1.4rem" }}
      >
        <Slider.Track style={{ background: "var(--cms-ui-elevated)", borderRadius: "999px", height: "0.35rem", flexGrow: 1 }}>
          <Slider.Range style={{ background: "var(--cms-ui-accent)", borderRadius: "999px", height: "100%" }} />
        </Slider.Track>
        <Slider.Thumb
          style={{
            width: "1rem",
            height: "1rem",
            borderRadius: "999px",
            background: "var(--cms-ui-surface)",
            border: "1px solid var(--cms-ui-border)",
          }}
        />
      </Slider.Root>
    </section>
  );
}

type RadixToastProps = {
  triggerLabel: string;
  title: string;
  description: string;
};

function resolveToastProps(rawProps: unknown): RadixToastProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    triggerLabel: asString(parsed.triggerLabel).trim() || "Show toast",
    title: asString(parsed.title).trim() || "Saved",
    description: asString(parsed.description).trim() || "Your content has been updated.",
  };
}

function RadixToastWidget({ props }: { props: RadixToastProps }) {
  const [open, setOpen] = useState(false);
  return (
    <section style={surfaceStyle}>
      <Toast.Provider swipeDirection="right">
        <button style={triggerButtonStyle} onClick={() => setOpen(true)}>
          {props.triggerLabel}
        </button>
        <Toast.Root open={open} onOpenChange={setOpen} duration={2200} style={popoverStyle}>
          <Toast.Title style={{ fontWeight: 700 }}>{props.title}</Toast.Title>
          <Toast.Description style={{ color: "var(--cms-ui-muted)" }}>{props.description}</Toast.Description>
        </Toast.Root>
        <Toast.Viewport
          style={{
            position: "fixed",
            right: "1rem",
            bottom: "1rem",
            display: "grid",
            gap: "0.4rem",
            zIndex: 2147483647,
            width: "min(22rem, calc(100vw - 1.5rem))",
          }}
        />
      </Toast.Provider>
    </section>
  );
}

type RadixToggleProps = {
  label: string;
  defaultPressed: boolean;
};

function resolveToggleProps(rawProps: unknown): RadixToggleProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    label: asString(parsed.label).trim() || "Bold",
    defaultPressed: asBoolean(parsed.defaultPressed, false),
  };
}

function RadixToggleWidget({ props }: { props: RadixToggleProps }) {
  return (
    <section style={surfaceStyle}>
      <Toggle.Root
        defaultPressed={props.defaultPressed}
        style={{
          ...inlineButtonStyle,
          width: "fit-content",
        }}
      >
        {props.label}
      </Toggle.Root>
    </section>
  );
}

type RadixToggleGroupProps = {
  type: "single" | "multiple";
  items: BasicOption[];
  defaultValue?: string;
  defaultValues?: string[];
};

function resolveToggleGroupProps(rawProps: unknown): RadixToggleGroupProps {
  const parsed = normalizeModuleProps(rawProps);
  const type = asString(parsed.type).trim().toLowerCase() === "multiple" ? "multiple" : "single";
  const items = toOptions(parsed.items, [
    { label: "Left", value: "left" },
    { label: "Center", value: "center" },
    { label: "Right", value: "right" },
  ]);
  const defaultValue = asString(parsed.defaultValue).trim();
  const defaultValues = Array.isArray(parsed.defaultValues)
    ? parsed.defaultValues.map((item) => asString(item).trim()).filter((item) => item.length > 0)
    : [];
  return {
    type,
    items,
    defaultValue: items.some((item) => item.value === defaultValue) ? defaultValue : items[0]?.value,
    defaultValues,
  };
}

function RadixToggleGroupWidget({ props }: { props: RadixToggleGroupProps }) {
  if (props.type === "multiple") {
    const defaultValues = props.defaultValues ?? [];
    const initial = defaultValues.length > 0 ? defaultValues : [props.items[0]?.value ?? ""];
    return (
      <section style={surfaceStyle}>
        <ToggleGroup.Root
          type="multiple"
          defaultValue={initial}
          style={{ display: "inline-flex", gap: "0.35rem" }}
        >
          {props.items.map((item) => (
            <ToggleGroup.Item key={item.value} value={item.value} style={inlineButtonStyle}>
              {item.label}
            </ToggleGroup.Item>
          ))}
        </ToggleGroup.Root>
      </section>
    );
  }

  return (
    <section style={surfaceStyle}>
      <ToggleGroup.Root type="single" defaultValue={props.defaultValue} style={{ display: "inline-flex", gap: "0.35rem" }}>
        {props.items.map((item) => (
          <ToggleGroup.Item key={item.value} value={item.value} style={inlineButtonStyle}>
            {item.label}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </section>
  );
}

type RadixToolbarProps = {
  actions: BasicOption[];
};

function resolveToolbarProps(rawProps: unknown): RadixToolbarProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    actions: toOptions(parsed.actions, [
      { label: "Bold", value: "bold" },
      { label: "Italic", value: "italic" },
      { label: "Underline", value: "underline" },
    ]),
  };
}

function RadixToolbarWidget({ props }: { props: RadixToolbarProps }) {
  return (
    <section style={surfaceStyle}>
      <Toolbar.Root style={{ display: "inline-flex", gap: "0.35rem" }}>
        {props.actions.map((action) => (
          <Toolbar.Button key={action.value} style={inlineButtonStyle}>
            {action.label}
          </Toolbar.Button>
        ))}
      </Toolbar.Root>
    </section>
  );
}

type RadixTooltipProps = {
  triggerLabel: string;
  content: string;
};

function resolveTooltipProps(rawProps: unknown): RadixTooltipProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    triggerLabel: asString(parsed.triggerLabel).trim() || "Hover me",
    content: asString(parsed.content).trim() || "Helpful tooltip content.",
  };
}

function RadixTooltipWidget({ props }: { props: RadixTooltipProps }) {
  return (
    <section style={surfaceStyle}>
      <Tooltip.Provider>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            <button style={triggerButtonStyle}>{props.triggerLabel}</button>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content sideOffset={6} style={popoverStyle}>
              {props.content}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>
    </section>
  );
}

export const radixExtraModules: CmsModuleDefinition[] = [
  defineModule({
    moduleKey: "radix-alert-dialog",
    componentType: "overlay.alert-dialog",
    resolveProps: resolveAlertDialogProps,
    render: (props) => <RadixAlertDialogWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-aspect-ratio",
    componentType: "media.aspect-ratio",
    resolveProps: resolveAspectRatioProps,
    render: (props) => <RadixAspectRatioWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-image",
    componentType: "media.image",
    resolveProps: resolveImageProps,
    render: (props) => <RadixImageWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-media",
    componentType: "media.generic",
    resolveProps: resolveMediaProps,
    render: (props) => <RadixMediaWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-avatar",
    componentType: "identity.avatar",
    resolveProps: resolveAvatarProps,
    render: (props) => <RadixAvatarWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-collapsible",
    componentType: "layout.collapsible",
    resolveProps: resolveCollapsibleProps,
    render: (props) => <RadixCollapsibleWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-context-menu",
    componentType: "navigation.context-menu",
    resolveProps: resolveContextMenuProps,
    render: (props) => <RadixContextMenuWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-dialog",
    componentType: "overlay.dialog",
    resolveProps: resolveDialogProps,
    render: (props) => <RadixDialogWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-dropdown-menu",
    componentType: "navigation.dropdown-menu",
    resolveProps: resolveDropdownMenuProps,
    render: (props) => <RadixDropdownMenuWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-hover-card",
    componentType: "overlay.hover-card",
    resolveProps: resolveHoverCardProps,
    render: (props) => <RadixHoverCardWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-label",
    componentType: "form.label",
    resolveProps: resolveLabelProps,
    render: (props) => <RadixLabelWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-menubar",
    componentType: "navigation.menubar",
    resolveProps: resolveMenubarProps,
    render: (props) => <RadixMenubarWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-navigation-menu",
    componentType: "navigation.navigation-menu",
    resolveProps: resolveNavigationMenuProps,
    render: (props) => <RadixNavigationMenuWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-popover",
    componentType: "overlay.popover",
    resolveProps: resolvePopoverProps,
    render: (props) => <RadixPopoverWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-progress",
    componentType: "feedback.progress",
    resolveProps: resolveProgressProps,
    render: (props) => <RadixProgressWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-radio-group",
    componentType: "form.radio-group",
    resolveProps: resolveRadioGroupProps,
    render: (props) => <RadixRadioGroupWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-scroll-area",
    componentType: "layout.scroll-area",
    resolveProps: resolveScrollAreaProps,
    render: (props) => <RadixScrollAreaWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-separator",
    componentType: "layout.separator",
    resolveProps: resolveSeparatorProps,
    render: (props) => <RadixSeparatorWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-slider",
    componentType: "form.slider",
    resolveProps: resolveSliderProps,
    render: (props) => <RadixSliderWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-toast",
    componentType: "feedback.toast",
    resolveProps: resolveToastProps,
    render: (props) => <RadixToastWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-toggle",
    componentType: "form.toggle",
    resolveProps: resolveToggleProps,
    render: (props) => <RadixToggleWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-toggle-group",
    componentType: "form.toggle-group",
    resolveProps: resolveToggleGroupProps,
    render: (props) => <RadixToggleGroupWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-toolbar",
    componentType: "navigation.toolbar",
    resolveProps: resolveToolbarProps,
    render: (props) => <RadixToolbarWidget props={props} />,
  }),
  defineModule({
    moduleKey: "radix-tooltip",
    componentType: "overlay.tooltip",
    resolveProps: resolveTooltipProps,
    render: (props) => <RadixTooltipWidget props={props} />,
  }),
];
