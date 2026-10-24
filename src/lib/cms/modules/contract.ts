import { normalizeImageSource } from "../directus/assets";
import type { ShellRuntimeV1 } from "@dotcomrow/shell-contract";

export type CmsModuleProps = Record<string, unknown>;

export type CmsModuleMountContext = {
  element: HTMLElement;
  moduleKey: string;
  props: CmsModuleProps;
  signal: AbortSignal;
  /** Additive contract-v1 facade. Legacy fields remain available during migration. */
  contractRuntime?: ShellRuntimeV1;
  environment: {
    cacheKey?: string;
    contentHash?: string;
    source?: string;
    graphql?: {
      httpUrl?: string;
      wsUrl?: string;
      authToken?: string;
    };
    auth?: {
      isAuthenticated?: boolean;
      accessToken?: string;
      idToken?: string;
      refreshToken?: string;
      expiresAt?: number | null;
      profile?: Record<string, unknown> | null;
    };
  };
};

export type CmsModuleStyleSpec = {
  kind: "inline" | "url";
  css?: string;
  url?: string;
  media?: string;
};

export type CmsModuleDefinition = {
  moduleKey: string;
  version: string;
  provider: string;
  componentType: string;
  supportsAsyncConfig: boolean;
  resolveProps?: (rawProps: unknown) => CmsModuleProps;
  getStyles?: () => CmsModuleStyleSpec[];
  mount: (context: CmsModuleMountContext) => void | (() => void) | Promise<void | (() => void)>;
};

const IMAGE_LIKE_PROP_KEYS = new Set([
  "image",
  "imageurl",
  "image_url",
  "src",
  "avatar",
  "avatarurl",
  "avatar_url",
  "icon",
  "iconurl",
  "icon_url",
  "logo",
  "logourl",
  "logo_url",
  "poster",
  "posterurl",
  "poster_url",
  "thumbnail",
  "thumbnailurl",
  "thumbnail_url",
  "media",
  "mediaurl",
  "media_url",
  "backgroundimage",
  "background_image",
  "backgroundurl",
  "background_url",
]);

function normalizeModulePropValue(value: unknown, keyHint = ""): unknown {
  if (typeof value === "string") {
    const normalizedKey = keyHint.trim().toLowerCase();
    if (IMAGE_LIKE_PROP_KEYS.has(normalizedKey)) {
      return normalizeImageSource(value) ?? value;
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => normalizeModulePropValue(entry, keyHint));
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const record = value as Record<string, unknown>;
  const normalized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    normalized[key] = normalizeModulePropValue(entry, key);
  }
  return normalized;
}

export function normalizeModuleProps(value: unknown): CmsModuleProps {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  return normalizeModulePropValue(value) as CmsModuleProps;
}

export function encodeModuleProps(props: unknown): string {
  try {
    return encodeURIComponent(JSON.stringify(normalizeModuleProps(props)));
  } catch {
    return encodeURIComponent("{}");
  }
}

export function decodeModuleProps(encodedValue: string | undefined): CmsModuleProps {
  if (!encodedValue) {
    return {};
  }
  try {
    const decoded = decodeURIComponent(encodedValue);
    return normalizeModuleProps(JSON.parse(decoded));
  } catch {
    return {};
  }
}
