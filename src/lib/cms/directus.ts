import { ARD_CONTENT_KEY } from "./public-ard-catalog";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { keycloakTokenUrlForRealm, resolveKeycloakRealmFromEnv } from "@lib/auth/keycloakRealm";
import {
  CONTENT_ITEMS_COLLECTION,
  CONTENT_REF_BLOCK_COLLECTION,
  CONTENT_TEMPLATES_COLLECTION,
  DEFAULT_ALLOW_CLIENT_HEADER_AUTH_FALLBACK,
  DEFAULT_ALLOW_RUNTIME_REFRESH,
  DEFAULT_COLLECTION,
  DEFAULT_DEBUG_LOGS,
  DEFAULT_FIELDS,
  DEFAULT_GRAPHQL_REQUEST_MAX_ATTEMPTS,
  DEFAULT_GRAPHQL_REQUEST_RETRY_BASE_MS,
  DEFAULT_LANGUAGE_CODE,
  DEFAULT_LAYOUT_COLLECTION,
  DEFAULT_LAYOUT_CSS_FIELD,
  DEFAULT_LAYOUT_FIELDS,
  DEFAULT_LAYOUT_HTML_FIELD,
  DEFAULT_LAYOUT_TEMPLATE_KEY_FIELD,
  DEFAULT_LOCAL_FALLBACK_ENDPOINT,
  DEFAULT_PAGE_FORCE_LOGIN_FOR_PAGE_ACCESS_FIELD,
  DEFAULT_PAGE_GA_MEASUREMENT_ID_FIELD,
  DEFAULT_PAGE_HEAD_APPLE_TOUCH_ICON_URL_FIELD,
  DEFAULT_PAGE_HEAD_CANONICAL_URL_FIELD,
  DEFAULT_PAGE_HEAD_DESCRIPTION_FIELD,
  DEFAULT_PAGE_HEAD_GENERATOR_FIELD,
  DEFAULT_PAGE_HEAD_ICON_16_URL_FIELD,
  DEFAULT_PAGE_HEAD_ICON_180_URL_FIELD,
  DEFAULT_PAGE_HEAD_ICON_192_URL_FIELD,
  DEFAULT_PAGE_HEAD_ICON_32_URL_FIELD,
  DEFAULT_PAGE_HEAD_ICON_512_URL_FIELD,
  DEFAULT_PAGE_HEAD_ICON_SVG_URL_FIELD,
  DEFAULT_PAGE_HEAD_ICON_URL_FIELD,
  DEFAULT_PAGE_HEAD_MANIFEST_SHORT_NAME_FIELD,
  DEFAULT_PAGE_HEAD_MANIFEST_SCREENSHOT_NARROW_URL_FIELD,
  DEFAULT_PAGE_HEAD_MANIFEST_SCREENSHOT_WIDE_URL_FIELD,
  DEFAULT_PAGE_HEAD_MANIFEST_URL_FIELD,
  DEFAULT_PAGE_HEAD_SPLASH_IMAGE_URL_FIELD,
  DEFAULT_PAGE_HEAD_MASK_ICON_COLOR_FIELD,
  DEFAULT_PAGE_HEAD_MASK_ICON_URL_FIELD,
  DEFAULT_PAGE_HEAD_ROBOTS_FIELD,
  DEFAULT_PAGE_HEAD_SHORTCUT_ICON_URL_FIELD,
  DEFAULT_PAGE_HEAD_THEME_COLOR_FIELD,
  DEFAULT_PAGE_HEAD_TITLE_FIELD,
  DEFAULT_PAGE_LAYOUT_CHROME_FIELD,
  DEFAULT_PAGE_LAYOUT_FIELD,
  DEFAULT_PAGE_OPENOBSERVE_RUM_CONFIG_FIELD,
  DEFAULT_PAGE_OPENOBSERVE_RUM_SCRIPT_URL_FIELD,
  DEFAULT_PAGE_CACHE_BROWSER_MAX_AGE_SECONDS_FIELD,
  DEFAULT_PAGE_CACHE_CDN_MAX_AGE_SECONDS_FIELD,
  DEFAULT_PAGE_CACHE_ENABLED_FIELD,
  DEFAULT_PAGE_CACHE_STALE_WHILE_REVALIDATE_SECONDS_FIELD,
  DEFAULT_PAGE_REQUIRED_ROLE_FOR_PAGE_ACCESS_FIELD,
  DEFAULT_PAGE_THEME_FIELD,
  DEFAULT_PAGE_THEME_MODE_FIELD,
  DEFAULT_PAGE_THEME_SWITCHER_DOCK_DIRECTION_FIELD,
  DEFAULT_PAGE_THEME_SWITCHER_POSITION_FIELD,
  DEFAULT_PAGE_WIDGET_DOCK_ENABLED_FIELD,
  DEFAULT_SERVICE_BINDING_ENDPOINT,
  DEFAULT_SLUG_FIELD,
  DEFAULT_THEME_COLLECTION,
  DEFAULT_THEME_CSS_DARK_FIELD,
  DEFAULT_THEME_CSS_FIELD,
  DEFAULT_THEME_CSS_LIGHT_FIELD,
  DEFAULT_THEME_FIELDS,
  DEFAULT_THEME_KEY_FIELD,
  DEFAULT_SEED_ON_MISS,
  DEFAULT_TOKEN_REQUEST_MAX_ATTEMPTS,
  DEFAULT_TOKEN_REQUEST_RETRY_BASE_MS,
  DEFAULT_TOKEN_REQUEST_TIMEOUT_MS,
  HERO_BLOCK_COLLECTION,
  MODULE_BLOCK_COLLECTION,
  MODULES_COLLECTION,
  PAGE_BLOCKS_COLLECTION,
  RETRYABLE_GRAPHQL_STATUS_CODES,
  RETRYABLE_TOKEN_STATUS_CODES,
  RICH_TEXT_BLOCK_COLLECTION,
  TEMPLATE_REF_BLOCK_COLLECTION,
  TEMPLATE_FUNCTIONS_COLLECTION,
  TOKEN_EXPIRY_SAFETY_SECONDS,
  identifierPattern,
} from "./directus/constants";
import {
  normalizeCmsContentSlug,
  normalizeCmsContentRoutePattern,
  normalizeCmsLanguageCode,
  resolveCmsContentCacheKey,
  resolveCmsContentCacheKeyPrefix,
} from "./directus/cache-key";
import { buildCmsPageBlockFilter } from "./directus/page-block-filter";
import {
  APP_SHELL_CACHE_PAYLOAD_VERSION,
  purgeCacheEntry,
  purgeCacheEntriesByPrefix,
  purgeCacheTable,
  readCache,
  writeCache,
} from "./directus/cache-store";
import {
  extractDirectusAssetPath,
  normalizeImageSource,
  rewriteAbsoluteDirectusAssetUrls,
} from "./directus/assets";
import {
  extractHomepageSections,
  renderLayoutTemplateHtml,
} from "./directus/render";
import {
  createTemplateFunctionRuntimeDescriptor,
  findPublicTemplateFunction,
  invokeTemplateFunctionRuntime,
  resolveTemplateFunctionRuntimeValues,
  templateReferencesTemplateFunctionRuntime,
} from "./template-function-runtime";
import {
  attachModuleServerStateDescriptors,
  renderRequestContextModuleState as renderRequestContextModuleStateCore,
} from "./module-server-state";
import { readGraphQLResponseBody } from "./graphql-response";
import {
  fetchGraphQLResponse,
  GraphQLTransportError,
} from "./graphql-transport";
import type {
  AppShellCacheVersion,
  AppShellCachePurgeOptions,
  AppShellCachePurgeResult,
  AppShellCachePurgeScope,
  AppShellCacheRefreshOptions,
  AppShellCacheRefreshResult,
  AppShellContentOptions,
  AppShellContent,
  AppShellSection,
  AppShellSitemapEntry,
  AppShellWidgetTextContent,
  CacheRow,
  CmsAnalyticsConfig,
  CmsAccessConfig,
  CmsCacheConfig,
  CmsHeadConfig,
  CmsLayoutConfig,
  CmsPageCacheConfig,
  CmsQueryConfig,
  CmsThemeConfig,
  D1Database,
  GraphQLPayload,
  PageBlockLink,
  RequestAuthMode,
  ServiceBindingFetcher,
  TokenPayload,
} from "./directus/types";

export type {
  AppShellCacheVersion,
  AppShellCachePurgeResult,
  AppShellCacheRefreshResult,
  AppShellContent,
  AppShellSection,
  AppShellSitemapEntry,
} from "./directus/types";
export {
  buildCmsContentRouteCandidates,
  matchCmsContentRoutePattern,
  normalizeCmsContentSlug,
  normalizeCmsContentRoutePattern,
  normalizeCmsLanguageCode,
  resolveCmsLanguageFromAcceptLanguage,
} from "./directus/cache-key";

let cachedAccessToken: { token: string; expiresAtEpoch: number } | null = null;
let inFlightAccessTokenRequest: Promise<string> | null = null;
let loggedAuthConfigSnapshot = false;

const DEFAULT_SHELL_WIDGET_TEXT_CONTENT_KEY = "shell:widget:browser-notifications:v1";
const CONTENT_TEMPLATE_PAGE_CONTEXT_FIELDS = [
  "id",
  "title",
  "slug",
  "site_key",
  "release_channel",
  "show_social_in_header",
  "show_social_in_footer",
  "social_profile_id",
  "social_profile_id.id",
  "social_profile_id.accounts",
  "social_profile_id.open_in_new_tab",
  "social_profile_id.accessible_label_prefix",
  "social_profile_id.icon_size",
  "social_profile_id.icon_color",
  "social_profile_id.orientation",
];
const CONTENT_TEMPLATE_OPTIONAL_PAGE_CONTEXT_FIELDS = new Set([
  "show_social_in_header",
  "show_social_in_footer",
  "social_profile_id",
  "social_profile_id.id",
  "social_profile_id.accounts",
  "social_profile_id.open_in_new_tab",
  "social_profile_id.accessible_label_prefix",
  "social_profile_id.icon_size",
  "social_profile_id.icon_color",
  "social_profile_id.orientation",
]);
const DEFAULT_SOCIAL_PROFILE_LABEL_PREFIX = "Social Profiles";
const DEFAULT_SOCIAL_PROFILE_ICON_SIZE = 20;
const DEFAULT_SOCIAL_PROFILE_ORIENTATION = "horizontal";
const DEFAULT_SOCIAL_PROFILES_COLLECTION = "cms_social_profiles";
const SOCIAL_PROFILE_FIELDS = [
  "id",
  "accounts",
  "open_in_new_tab",
  "accessible_label_prefix",
  "icon_size",
  "icon_color",
  "orientation",
];
const SOCIAL_PROFILE_FALLBACK_FIELD_SETS = [
  SOCIAL_PROFILE_FIELDS,
  ["id", "accounts"],
  ["id"],
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && !Array.isArray(value);
}

function readShellWidgetTextContentKey(): string {
  const explicit = (process.env.DIRECTUS_SHELL_WIDGET_TEXT_CONTENT_KEY ?? "").trim();
  return explicit || DEFAULT_SHELL_WIDGET_TEXT_CONTENT_KEY;
}

function buildGlobalOrSiteScopeFilter(siteKey: string): Record<string, unknown>[] {
  const normalizedSiteKey = siteKey.trim();
  if (!normalizedSiteKey) {
    return [];
  }

  return [
    {
      _or: [
        { site_key: { _empty: true } },
        { site_key: { _eq: normalizedSiteKey } },
      ],
    },
  ];
}

function asBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return fallback;
}

function requireNonEmptyEnv(name: string): string {
  const value = process.env[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing required environment variable '${name}'.`);
  }
  return value.trim();
}

function requireBooleanEnv(name: string): boolean {
  const value = requireNonEmptyEnv(name).toLowerCase();
  if (["1", "true", "yes", "on"].includes(value)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(value)) {
    return false;
  }
  throw new Error(`Invalid boolean for environment variable '${name}'.`);
}

function requireReleaseChannelEnv(name: string): "preview" | "prod" {
  const value = requireNonEmptyEnv(name).toLowerCase();
  if (value === "preview" || value === "prod") {
    return value;
  }
  throw new Error(`Invalid release channel for environment variable '${name}'. Expected preview|prod.`);
}

function asPositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return parsed;
}

function asNonNegativeInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }
  return parsed;
}

function stringifyError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "Unknown error";
}

function summarizeUrlForLogs(value: string): string {
  try {
    const parsed = new URL(value);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return value;
  }
}

function summarizeSecretForLogs(value: string | undefined): {
  set: boolean;
  length: number;
  fingerprint: string | null;
} {
  const trimmed = (value ?? "").trim();
  if (!trimmed) {
    return {
      set: false,
      length: 0,
      fingerprint: null,
    };
  }

  return {
    set: true,
    length: trimmed.length,
    fingerprint: hashFnv1a(trimmed),
  };
}

function logAuthConfigSnapshotOnce(details: {
  tokenUrl: string;
  maxAttempts: number;
  retryBaseMs: number;
  timeoutMs: number;
  hasAudience: boolean;
  hasScope: boolean;
}): void {
  if (loggedAuthConfigSnapshot || !isDebugLogsEnabled()) {
    return;
  }

  const tokenUrl = details.tokenUrl.trim();
  let tokenUrlHost = "";
  let tokenUrlPath = "";
  try {
    const parsed = new URL(tokenUrl);
    tokenUrlHost = parsed.host;
    tokenUrlPath = parsed.pathname;
  } catch {
    // leave host/path empty when URL is invalid; summary still logs raw-safe value
  }

  const snapshot = {
    keycloakRealm: resolveKeycloakRealmFromEnv(),
    directusContentAppId: (process.env.DIRECTUS_CONTENT_APP_ID ?? "").trim(),
    directusContentSiteKey: (process.env.DIRECTUS_CONTENT_SITE_KEY ?? "").trim(),
    directusAuthTokenUrl: summarizeUrlForLogs(tokenUrl),
    directusAuthTokenUrlHost: tokenUrlHost,
    directusAuthTokenUrlPath: tokenUrlPath,
    directusAuthAudience: (process.env.DIRECTUS_AUTH_AUDIENCE ?? "").trim(),
    directusAuthScope: (process.env.DIRECTUS_AUTH_SCOPE ?? "").trim(),
    cacheRefreshAuthIssuer: (process.env.CACHE_REFRESH_AUTH_ISSUER ?? "").trim(),
    cacheRefreshAuthJwksUrl: summarizeUrlForLogs(
      (process.env.CACHE_REFRESH_AUTH_JWKS_URL ?? "").trim(),
    ),
    cacheRefreshAuthAllowedClients: (process.env.CACHE_REFRESH_AUTH_ALLOWED_CLIENTS ?? "").trim(),
    directusAllowClientHeaderAuthFallback: (process.env.DIRECTUS_ALLOW_CLIENT_HEADER_AUTH_FALLBACK ??
      "").trim(),
    directusClientId: summarizeSecretForLogs(process.env.DIRECTUS_CLIENT_ID),
    directusClientSecret: summarizeSecretForLogs(process.env.DIRECTUS_CLIENT_SECRET),
    tokenRequestMaxAttempts: details.maxAttempts,
    tokenRequestRetryBaseMs: details.retryBaseMs,
    tokenRequestTimeoutMs: details.timeoutMs,
    tokenRequestHasAudience: details.hasAudience,
    tokenRequestHasScope: details.hasScope,
  };

  logDebug("auth_config_snapshot", snapshot);
  console.log(
    `[directus-cache] auth_config_snapshot_flat ${JSON.stringify(snapshot)}`,
  );

  loggedAuthConfigSnapshot = true;
}

function isDebugLogsEnabled(): boolean {
  return asBoolean(process.env.DIRECTUS_DEBUG_LOGS, DEFAULT_DEBUG_LOGS);
}

function logDebug(event: string, details?: Record<string, unknown>): void {
  if (!isDebugLogsEnabled()) {
    return;
  }

  if (details) {
    console.log(`[directus-cache] ${event}`, details);
    return;
  }

  console.log(`[directus-cache] ${event}`);
}

function logInfo(event: string, details?: Record<string, unknown>): void {
  console.info(`[directus-cache] ${event}`, details ?? {});
}

function logError(event: string, error: unknown, details?: Record<string, unknown>): void {
  console.error(`[directus-cache] ${event}: ${stringifyError(error)}`, details ?? {});
}

function hashFnv1a(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = (hash + (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function stableJsonStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJsonStringify(entry)).join(",")}]`;
  }

  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJsonStringify(value[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value) ?? "null";
}

function buildSyntheticSourceHash(contentJson: Record<string, unknown>): string {
  return `v1-${hashFnv1a(stableJsonStringify(contentJson))}`;
}

function buildSyntheticContentVersion(sourceHash: string): number {
  const hex = sourceHash.replace(/^v\d+-/, "").slice(0, 7);
  const parsed = Number.parseInt(hex, 16);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function buildSyntheticBlockTranslationId(collection: string, sourceId: string): string {
  const seed = `${collection}:${sourceId}`;
  const hex = [
    hashFnv1a(`${seed}:0`),
    hashFnv1a(`${seed}:1`),
    hashFnv1a(`${seed}:2`),
    hashFnv1a(`${seed}:3`),
  ].join("");
  const chars = hex.slice(0, 32).split("");
  chars[12] = "5";
  chars[16] = ((Number.parseInt(chars[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const uuid = chars.join("");
  return `${uuid.slice(0, 8)}-${uuid.slice(8, 12)}-${uuid.slice(12, 16)}-${uuid.slice(16, 20)}-${uuid.slice(20, 32)}`;
}

function buildContentHash(
  content: Pick<
    AppShellContent,
    | "hero"
    | "sections"
    | "renderedHtml"
    | "renderedCss"
    | "themeCssLight"
    | "themeCssDark"
    | "languageCode"
    | "resolvedLanguageCode"
    | "languageFallbackUsed"
    | "layoutTemplateKey"
    | "layoutChrome"
    | "themePackageKey"
    | "themeMode"
    | "widgetDockEnabled"
    | "profilePreferencesEnabled"
    | "shellWidgetText"
    | "themeSwitcherPosition"
    | "themeSwitcherDockDirection"
    | "analyticsGoogleMeasurementId"
    | "analyticsOpenObserveRumScriptUrl"
    | "analyticsOpenObserveRumConfig"
    | "pageCacheEnabled"
    | "pageCacheBrowserMaxAgeSeconds"
    | "pageCacheCdnMaxAgeSeconds"
    | "pageCacheStaleWhileRevalidateSeconds"
    | "forceLoginForPageAccess"
    | "requiredRoleForPageAccess"
    | "headTitle"
    | "headDescription"
    | "headThemeColor"
    | "headManifestUrl"
    | "headManifestShortName"
    | "headIconUrl"
    | "headAppleTouchIconUrl"
    | "headShortcutIconUrl"
    | "headIconSvgUrl"
    | "headIcon16Url"
    | "headIcon32Url"
    | "headIcon180Url"
    | "headIcon192Url"
    | "headIcon512Url"
    | "headMaskIconUrl"
    | "headMaskIconColor"
    | "headCanonicalUrl"
    | "headRobots"
    | "headGenerator"
    | "headManifestScreenshotWideUrl"
    | "headManifestScreenshotNarrowUrl"
    | "headSplashImageUrl"
  >,
): string {
  const stablePayload = JSON.stringify({
    hero: content.hero,
    sections: content.sections,
    renderedHtml: content.renderedHtml,
    renderedCss: content.renderedCss ?? "",
    themeCssLight: content.themeCssLight ?? "",
    themeCssDark: content.themeCssDark ?? "",
    languageCode: content.languageCode,
    resolvedLanguageCode: content.resolvedLanguageCode ?? "",
    languageFallbackUsed: content.languageFallbackUsed === true,
    layoutTemplateKey: content.layoutTemplateKey ?? "",
    layoutChrome: content.layoutChrome ?? "carded",
    themePackageKey: content.themePackageKey ?? "",
    themeMode: content.themeMode ?? "",
    widgetDockEnabled:
      typeof content.widgetDockEnabled === "boolean" ? content.widgetDockEnabled : "",
    profilePreferencesEnabled: content.profilePreferencesEnabled === true,
    shellWidgetText: content.shellWidgetText ?? {},
    themeSwitcherPosition: content.themeSwitcherPosition ?? "",
    themeSwitcherDockDirection: content.themeSwitcherDockDirection ?? "",
    analyticsGoogleMeasurementId: content.analyticsGoogleMeasurementId ?? "",
    analyticsOpenObserveRumScriptUrl: content.analyticsOpenObserveRumScriptUrl ?? "",
    analyticsOpenObserveRumConfig: content.analyticsOpenObserveRumConfig ?? {},
    pageCacheEnabled:
      typeof content.pageCacheEnabled === "boolean" ? content.pageCacheEnabled : false,
    pageCacheBrowserMaxAgeSeconds:
      typeof content.pageCacheBrowserMaxAgeSeconds === "number"
        ? content.pageCacheBrowserMaxAgeSeconds
        : 0,
    pageCacheCdnMaxAgeSeconds:
      typeof content.pageCacheCdnMaxAgeSeconds === "number"
        ? content.pageCacheCdnMaxAgeSeconds
        : 0,
    pageCacheStaleWhileRevalidateSeconds:
      typeof content.pageCacheStaleWhileRevalidateSeconds === "number"
        ? content.pageCacheStaleWhileRevalidateSeconds
        : 0,
    forceLoginForPageAccess:
      typeof content.forceLoginForPageAccess === "boolean"
        ? content.forceLoginForPageAccess
        : false,
    requiredRoleForPageAccess: content.requiredRoleForPageAccess ?? "",
    headTitle: content.headTitle ?? "",
    headDescription: content.headDescription ?? "",
    headThemeColor: content.headThemeColor ?? "",
    headManifestUrl: content.headManifestUrl ?? "",
    headManifestShortName: content.headManifestShortName ?? "",
    headManifestScreenshotWideUrl: content.headManifestScreenshotWideUrl ?? "",
    headManifestScreenshotNarrowUrl: content.headManifestScreenshotNarrowUrl ?? "",
    headSplashImageUrl: content.headSplashImageUrl ?? "",
    headIconUrl: content.headIconUrl ?? "",
    headAppleTouchIconUrl: content.headAppleTouchIconUrl ?? "",
    headShortcutIconUrl: content.headShortcutIconUrl ?? "",
    headIconSvgUrl: content.headIconSvgUrl ?? "",
    headIcon16Url: content.headIcon16Url ?? "",
    headIcon32Url: content.headIcon32Url ?? "",
    headIcon180Url: content.headIcon180Url ?? "",
    headIcon192Url: content.headIcon192Url ?? "",
    headIcon512Url: content.headIcon512Url ?? "",
    headMaskIconUrl: content.headMaskIconUrl ?? "",
    headMaskIconColor: content.headMaskIconColor ?? "",
    headCanonicalUrl: content.headCanonicalUrl ?? "",
    headRobots: content.headRobots ?? "",
    headGenerator: content.headGenerator ?? "",
  });
  return `v1-${hashFnv1a(stablePayload)}`;
}

function isTransientGraphQLErrorMessage(message: string): boolean {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("mismatched_schema") ||
    normalized.includes("catalog version mismatch") ||
    normalized.includes("catalog snapshot") ||
    normalized.includes("ddl occurred while processing") ||
    normalized.includes("too many requests") ||
    normalized.includes("rate limit") ||
    normalized.includes("timeout") ||
    normalized.includes("temporarily unavailable") ||
    normalized.includes("connection reset") ||
    normalized.includes("econnreset") ||
    normalized.includes("http 5")
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeIdentifier(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }

  return identifierPattern.test(value) ? value : fallback;
}

function parseFields(csv: string | undefined, fallback: string[] = DEFAULT_FIELDS): string[] {
  const rawFields = csv
    ?.split(",")
    .map((field) => field.trim())
    .filter((field) => field.length > 0) ?? [];

  const safeFields = rawFields.filter((field) => identifierPattern.test(field));
  return safeFields.length > 0 ? safeFields : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return undefined;
}

const ASSET_EXTENSION_PATTERN =
  /\.(?:png|apng|jpg|jpeg|gif|webp|svg|avif|ico|bmp|tif|tiff|heic|heif|css)(?:$|[?#])/i;
const ASSET_PATH_PATTERN = /\/assets\/[^?\s"'`<>)]+/i;
const HTML_ASSET_ATTRIBUTE_PATTERN = /\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi;
const HTML_SRCSET_ATTRIBUTE_PATTERN = /\bsrcset\s*=\s*["']([^"']+)["']/gi;
const CSS_URL_PATTERN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const IMAGE_KEY_PATTERN = /(image|icon|logo|avatar|thumbnail|sprite|background|poster|favicon)/i;

function readAssetPrewarmEnabled(): boolean {
  return asBoolean(process.env.DIRECTUS_CACHE_PREWARM_ASSETS, true);
}

function readAssetPrewarmLimit(): number {
  return Math.min(
    200,
    asPositiveInteger(process.env.DIRECTUS_CACHE_PREWARM_MAX_ASSETS, 64),
  );
}

function readAssetPrewarmConcurrency(): number {
  return Math.min(
    16,
    asPositiveInteger(process.env.DIRECTUS_CACHE_PREWARM_CONCURRENCY, 4),
  );
}

function readAssetPrewarmTimeoutMs(): number {
  return Math.min(
    30000,
    asPositiveInteger(process.env.DIRECTUS_CACHE_PREWARM_TIMEOUT_MS, 8000),
  );
}

function readLanguageFallbackRefreshSeconds(): number {
  return Math.min(
    86400,
    asNonNegativeInteger(process.env.DIRECTUS_CACHE_LANGUAGE_FALLBACK_REFRESH_SECONDS, 60),
  );
}

function normalizePotentialAssetUrl(value: string): string {
  return value.trim().replace(/^['"]+|['"]+$/g, "");
}

function looksLikeAssetReference(value: string): boolean {
  const normalized = normalizePotentialAssetUrl(value);
  if (!normalized) {
    return false;
  }

  const lower = normalized.toLowerCase();
  if (
    lower.startsWith("data:") ||
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("tel:")
  ) {
    return false;
  }

  return ASSET_PATH_PATTERN.test(normalized) || ASSET_EXTENSION_PATTERN.test(normalized);
}

function resolveAssetUrlForPrewarm(value: string, assetBaseUrl: string): string | null {
  const normalized = normalizePotentialAssetUrl(value);
  if (!normalized) {
    return null;
  }

  const directusAssetPath = extractDirectusAssetPath(normalized);
  if (directusAssetPath) {
    if (!assetBaseUrl) {
      return null;
    }
    try {
      return new URL(directusAssetPath, assetBaseUrl).toString();
    } catch {
      return null;
    }
  }

  if (/^https?:\/\//i.test(normalized)) {
    return normalized;
  }

  if (normalized.startsWith("//")) {
    return `https:${normalized}`;
  }

  if (normalized.startsWith("/")) {
    if (!assetBaseUrl) {
      return null;
    }
    try {
      return new URL(normalized, assetBaseUrl).toString();
    } catch {
      return null;
    }
  }

  return null;
}

function collectAssetUrlsFromText(text: string, sink: Set<string>): void {
  if (!text) {
    return;
  }

  for (const pattern of [HTML_ASSET_ATTRIBUTE_PATTERN, HTML_SRCSET_ATTRIBUTE_PATTERN]) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const rawValue = normalizePotentialAssetUrl(match[1] ?? "");
      if (!rawValue) {
        continue;
      }

      if (pattern === HTML_SRCSET_ATTRIBUTE_PATTERN) {
        rawValue
          .split(",")
          .map((entry) => normalizePotentialAssetUrl(entry.split(/\s+/)[0] ?? ""))
          .filter((entry) => looksLikeAssetReference(entry))
          .forEach((entry) => sink.add(entry));
        continue;
      }

      if (looksLikeAssetReference(rawValue)) {
        sink.add(rawValue);
      }
    }
  }

  CSS_URL_PATTERN.lastIndex = 0;
  let cssMatch: RegExpExecArray | null;
  while ((cssMatch = CSS_URL_PATTERN.exec(text)) !== null) {
    const rawValue = normalizePotentialAssetUrl(cssMatch[2] ?? "");
    if (looksLikeAssetReference(rawValue)) {
      sink.add(rawValue);
    }
  }
}

function collectAssetUrlsFromUnknown(
  value: unknown,
  sink: Set<string>,
  keyHint = "",
): void {
  if (typeof value === "string") {
    const normalized = normalizePotentialAssetUrl(value);
    if (!normalized) {
      return;
    }
    if (looksLikeAssetReference(normalized) || IMAGE_KEY_PATTERN.test(keyHint)) {
      sink.add(normalized);
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((entry) => collectAssetUrlsFromUnknown(entry, sink, keyHint));
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  Object.entries(value).forEach(([key, nextValue]) => {
    collectAssetUrlsFromUnknown(nextValue, sink, key);
  });
}

function collectCacheWarmAssetUrls(content: AppShellContent): string[] {
  const urls = new Set<string>();

  [
    content.headIconUrl,
    content.headAppleTouchIconUrl,
    content.headShortcutIconUrl,
    content.headIconSvgUrl,
    content.headIcon16Url,
    content.headIcon32Url,
    content.headIcon180Url,
    content.headIcon192Url,
    content.headIcon512Url,
    content.headMaskIconUrl,
    content.headManifestUrl,
    content.headManifestScreenshotWideUrl,
    content.headManifestScreenshotNarrowUrl,
    content.headSplashImageUrl,
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .forEach((value) => {
      if (looksLikeAssetReference(value)) {
        urls.add(normalizePotentialAssetUrl(value));
      }
    });

  collectAssetUrlsFromUnknown(content.hero, urls, "hero");
  collectAssetUrlsFromUnknown(content.sections, urls, "sections");
  collectAssetUrlsFromText(content.renderedHtml ?? "", urls);
  collectAssetUrlsFromText(content.renderedCss ?? "", urls);
  collectAssetUrlsFromText(content.themeCssLight ?? "", urls);
  collectAssetUrlsFromText(content.themeCssDark ?? "", urls);

  return Array.from(urls);
}

async function prewarmAssetUrls(
  content: AppShellContent,
  options: { assetBaseUrl?: string } = {},
): Promise<{ discovered: number; prewarmed: number; failed: number }> {
  if (!readAssetPrewarmEnabled()) {
    return { discovered: 0, prewarmed: 0, failed: 0 };
  }

  const baseUrl = (options.assetBaseUrl ?? "").trim();
  const limit = readAssetPrewarmLimit();
  const timeoutMs = readAssetPrewarmTimeoutMs();
  const concurrency = readAssetPrewarmConcurrency();
  const candidates = collectCacheWarmAssetUrls(content)
    .map((url) => resolveAssetUrlForPrewarm(url, baseUrl))
    .filter((url): url is string => Boolean(url))
    .slice(0, limit);

  if (candidates.length === 0) {
    return { discovered: 0, prewarmed: 0, failed: 0 };
  }

  let cursor = 0;
  let prewarmed = 0;
  let failed = 0;

  const workers = Array.from({ length: Math.min(concurrency, candidates.length) }, async () => {
    while (true) {
      const currentIndex = cursor;
      cursor += 1;
      if (currentIndex >= candidates.length) {
        return;
      }

      const target = candidates[currentIndex];
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetch(target, {
          method: "GET",
          redirect: "follow",
          signal: controller.signal,
          headers: {
            accept: "image/*,text/css,*/*;q=0.8",
          },
        });
        if (response.ok || response.status === 304) {
          prewarmed += 1;
        } else {
          failed += 1;
        }
        response.body?.cancel().catch(() => undefined);
      } catch {
        failed += 1;
      } finally {
        clearTimeout(timeout);
      }
    }
  });

  await Promise.all(workers);
  return {
    discovered: candidates.length,
    prewarmed,
    failed,
  };
}

function normalizeThemeMode(value: unknown): "auto" | "light" | "dark" | undefined {
  const mode = asOptionalString(value)?.trim().toLowerCase();
  if (mode === "auto") {
    return "auto";
  }
  if (mode === "light" || mode === "dark") {
    return mode;
  }
  return undefined;
}

function normalizeLayoutChrome(value: unknown): "carded" | "bare" {
  const chrome = asOptionalString(value)?.trim().toLowerCase();
  if (chrome === "bare" || chrome === "borderless" || chrome === "none") {
    return "bare";
  }
  return "carded";
}

function normalizeWidgetDockEnabled(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  const normalized = asOptionalString(value)?.trim().toLowerCase();
  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") {
    return false;
  }
  return undefined;
}

function normalizeThemeSwitcherPosition(
  value: unknown,
): "top-right" | "top-left" | "bottom-right" | "bottom-left" | undefined {
  const position = asOptionalString(value)?.trim().toLowerCase();
  if (
    position === "top-right" ||
    position === "top-left" ||
    position === "bottom-right" ||
    position === "bottom-left"
  ) {
    return position;
  }
  return undefined;
}

function normalizeThemeSwitcherDockDirection(value: unknown): "vertical" | "horizontal" | undefined {
  const direction = asOptionalString(value)?.trim().toLowerCase();
  if (direction === "vertical") {
    return "vertical";
  }
  if (direction === "horizontal") {
    return "horizontal";
  }
  return undefined;
}

function normalizeGaMeasurementId(value: unknown): string | undefined {
  const candidate = asOptionalString(value)?.trim();
  if (!candidate) {
    return undefined;
  }
  if (!/^G-[A-Za-z0-9_-]{4,32}$/.test(candidate)) {
    return undefined;
  }
  return candidate;
}

function normalizeOpenObserveRumScriptUrl(value: unknown): string | undefined {
  const candidate = asOptionalString(value)?.trim();
  if (!candidate) {
    return undefined;
  }
  if (/[<>\\]/.test(candidate)) {
    return undefined;
  }
  if (!/^https?:\/\//i.test(candidate)) {
    if (candidate.startsWith("/") && !candidate.startsWith("//")) {
      return candidate;
    }
    return undefined;
  }
  return candidate;
}

function normalizeOpenObserveRumConfig(value: unknown): Record<string, unknown> | undefined {
  const parsed = parseJsonIfString(value);
  if (!isRecord(parsed)) {
    return undefined;
  }
  return parsed;
}

function normalizePageCacheEnabled(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  const normalized = asOptionalString(value)?.trim().toLowerCase();
  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") {
    return false;
  }
  return false;
}

function normalizePageCacheDurationSeconds(
  value: unknown,
  fallback: number,
  maxSeconds: number,
): number {
  const rawValue = typeof value === "number" ? value : Number.parseInt(asOptionalString(value) ?? "", 10);
  if (!Number.isFinite(rawValue)) {
    return fallback;
  }
  return Math.min(maxSeconds, Math.max(0, Math.floor(rawValue)));
}

function normalizeForceLoginForPageAccess(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  const normalized = asOptionalString(value)?.trim().toLowerCase();
  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") {
    return false;
  }
  return false;
}

function normalizeRequiredRoleForPageAccess(value: unknown): string | undefined {
  const normalized = normalizeTrimmedString(value);
  if (!normalized) {
    return undefined;
  }
  if (normalized.toLowerCase() === "none") {
    return undefined;
  }
  return normalized;
}

function normalizeTrimmedString(value: unknown): string | undefined {
  const candidate = asOptionalString(value)?.trim();
  return candidate && candidate.length > 0 ? candidate : undefined;
}

function normalizeThemeColor(value: unknown): string | undefined {
  const candidate = normalizeTrimmedString(value)?.toLowerCase();
  if (!candidate) {
    return undefined;
  }
  if (!/^#[0-9a-f]{3}([0-9a-f]{3}|[0-9a-f]{5})?$/.test(candidate)) {
    return undefined;
  }
  return candidate;
}

function normalizeHeadUrl(
  value: unknown,
  options: { allowDataImage?: boolean } = {},
): string | undefined {
  const directusAssetPath = extractDirectusAssetPath(value);
  if (directusAssetPath) {
    return directusAssetPath;
  }

  const candidate = normalizeTrimmedString(value);
  if (!candidate) {
    return undefined;
  }
  if (candidate.startsWith("/")) {
    return candidate;
  }
  if (/^https?:\/\//i.test(candidate)) {
    return candidate;
  }
  if (options.allowDataImage === true && /^data:image\/[a-z0-9.+-]+[;,]/i.test(candidate)) {
    return candidate;
  }
  return undefined;
}

function normalizeHeadIconUrl(value: unknown): string | undefined {
  return normalizeHeadUrl(value, { allowDataImage: true });
}

const SECTION_MEDIA_FIELD_KEYS = new Set([
  "background_image",
  "image",
  "image_url",
  "imageurl",
  "src",
  "avatar",
  "avatar_url",
  "avatarurl",
  "icon",
  "icon_url",
  "iconurl",
  "logo",
  "logo_url",
  "logourl",
  "poster",
  "poster_url",
  "posterurl",
  "thumbnail",
  "thumbnail_url",
  "thumbnailurl",
]);

function normalizeSectionAssetFields(section: AppShellSection): AppShellSection {
  const normalized: AppShellSection = {
    ...section,
  };

  for (const [key, value] of Object.entries(section)) {
    const normalizedKey = key.toLowerCase();
    if (normalizedKey === "rendered_html" && typeof value === "string") {
      normalized[key] = rewriteAbsoluteDirectusAssetUrls(value);
      continue;
    }
    if (normalizedKey === "body" && typeof value === "string") {
      normalized[key] = rewriteAbsoluteDirectusAssetUrls(value);
      continue;
    }
    if (!SECTION_MEDIA_FIELD_KEYS.has(normalizedKey)) {
      continue;
    }
    const normalizedAsset = normalizeImageSource(value);
    if (normalizedAsset) {
      normalized[key] = normalizedAsset;
    }
  }

  return normalized;
}

function parseJsonIfString(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function readQueryConfig(options: AppShellContentOptions = {}): CmsQueryConfig {
  const collection = sanitizeIdentifier(
    process.env.DIRECTUS_CONTENT_COLLECTION,
    DEFAULT_COLLECTION,
  );
  const slugField = sanitizeIdentifier(
    process.env.DIRECTUS_CONTENT_SLUG_FIELD,
    DEFAULT_SLUG_FIELD,
  );
  const slug = normalizeCmsContentRoutePattern(options.slug)
    ?? normalizeCmsContentRoutePattern(requireNonEmptyEnv("DIRECTUS_CONTENT_SLUG"));
  if (!slug) {
    throw new Error("DIRECTUS_CONTENT_SLUG must be a valid page slug or route pattern.");
  }
  const languageCode = normalizeCmsLanguageCode(options.languageCode);

  return {
    collection,
    fields: parseFields(process.env.DIRECTUS_CONTENT_FIELDS),
    slug,
    languageCode,
    slugField,
    appId: requireNonEmptyEnv("DIRECTUS_CONTENT_APP_ID"),
    siteKey: requireNonEmptyEnv("DIRECTUS_CONTENT_SITE_KEY"),
    releaseChannel: requireReleaseChannelEnv("DIRECTUS_CONTENT_RELEASE_CHANNEL"),
    useSlugFilter: requireBooleanEnv("DIRECTUS_CONTENT_USE_SLUG_FILTER"),
  };
}

function readLayoutConfig(): CmsLayoutConfig {
  return {
    collection: sanitizeIdentifier(
      process.env.DIRECTUS_LAYOUT_COLLECTION,
      DEFAULT_LAYOUT_COLLECTION,
    ),
    fields: parseFields(
      process.env.DIRECTUS_LAYOUT_FIELDS ?? DEFAULT_LAYOUT_FIELDS.join(","),
      DEFAULT_LAYOUT_FIELDS,
    ),
    pageLayoutField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_LAYOUT_FIELD,
      DEFAULT_PAGE_LAYOUT_FIELD,
    ),
    pageLayoutChromeField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_LAYOUT_CHROME_FIELD,
      DEFAULT_PAGE_LAYOUT_CHROME_FIELD,
    ),
    templateKeyField: sanitizeIdentifier(
      process.env.DIRECTUS_LAYOUT_TEMPLATE_KEY_FIELD,
      DEFAULT_LAYOUT_TEMPLATE_KEY_FIELD,
    ),
    htmlField: sanitizeIdentifier(process.env.DIRECTUS_LAYOUT_HTML_FIELD, DEFAULT_LAYOUT_HTML_FIELD),
    cssField: sanitizeIdentifier(process.env.DIRECTUS_LAYOUT_CSS_FIELD, DEFAULT_LAYOUT_CSS_FIELD),
  };
}

function readThemeConfig(): CmsThemeConfig {
  return {
    collection: sanitizeIdentifier(
      process.env.DIRECTUS_THEME_COLLECTION,
      DEFAULT_THEME_COLLECTION,
    ),
    fields: parseFields(
      process.env.DIRECTUS_THEME_FIELDS ?? DEFAULT_THEME_FIELDS.join(","),
      DEFAULT_THEME_FIELDS,
    ),
    pageThemeField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_THEME_FIELD,
      DEFAULT_PAGE_THEME_FIELD,
    ),
    pageThemeModeField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_THEME_MODE_FIELD,
      DEFAULT_PAGE_THEME_MODE_FIELD,
    ),
    pageWidgetDockEnabledField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_WIDGET_DOCK_ENABLED_FIELD,
      DEFAULT_PAGE_WIDGET_DOCK_ENABLED_FIELD,
    ),
    pageThemeSwitcherPositionField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_THEME_SWITCHER_POSITION_FIELD,
      DEFAULT_PAGE_THEME_SWITCHER_POSITION_FIELD,
    ),
    pageThemeSwitcherDockDirectionField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_THEME_SWITCHER_DOCK_DIRECTION_FIELD,
      DEFAULT_PAGE_THEME_SWITCHER_DOCK_DIRECTION_FIELD,
    ),
    themeKeyField: sanitizeIdentifier(
      process.env.DIRECTUS_THEME_KEY_FIELD,
      DEFAULT_THEME_KEY_FIELD,
    ),
    cssLightField: sanitizeIdentifier(
      process.env.DIRECTUS_THEME_CSS_LIGHT_FIELD,
      DEFAULT_THEME_CSS_LIGHT_FIELD,
    ),
    cssDarkField: sanitizeIdentifier(
      process.env.DIRECTUS_THEME_CSS_DARK_FIELD,
      DEFAULT_THEME_CSS_DARK_FIELD,
    ),
    cssField: sanitizeIdentifier(process.env.DIRECTUS_THEME_CSS_FIELD, DEFAULT_THEME_CSS_FIELD),
  };
}

function readAnalyticsConfig(): CmsAnalyticsConfig {
  return {
    pageGaMeasurementIdField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_GA_MEASUREMENT_ID_FIELD,
      DEFAULT_PAGE_GA_MEASUREMENT_ID_FIELD,
    ),
    pageOpenObserveRumScriptUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_OPENOBSERVE_RUM_SCRIPT_URL_FIELD,
      DEFAULT_PAGE_OPENOBSERVE_RUM_SCRIPT_URL_FIELD,
    ),
    pageOpenObserveRumConfigField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_OPENOBSERVE_RUM_CONFIG_FIELD,
      DEFAULT_PAGE_OPENOBSERVE_RUM_CONFIG_FIELD,
    ),
  };
}

function readPageCacheConfig(): CmsPageCacheConfig {
  return {
    pageCacheEnabledField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_CACHE_ENABLED_FIELD,
      DEFAULT_PAGE_CACHE_ENABLED_FIELD,
    ),
    pageCacheBrowserMaxAgeSecondsField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_CACHE_BROWSER_MAX_AGE_SECONDS_FIELD,
      DEFAULT_PAGE_CACHE_BROWSER_MAX_AGE_SECONDS_FIELD,
    ),
    pageCacheCdnMaxAgeSecondsField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_CACHE_CDN_MAX_AGE_SECONDS_FIELD,
      DEFAULT_PAGE_CACHE_CDN_MAX_AGE_SECONDS_FIELD,
    ),
    pageCacheStaleWhileRevalidateSecondsField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_CACHE_STALE_WHILE_REVALIDATE_SECONDS_FIELD,
      DEFAULT_PAGE_CACHE_STALE_WHILE_REVALIDATE_SECONDS_FIELD,
    ),
  };
}

function readAccessConfig(): CmsAccessConfig {
  return {
    pageForceLoginForPageAccessField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_FORCE_LOGIN_FOR_PAGE_ACCESS_FIELD,
      DEFAULT_PAGE_FORCE_LOGIN_FOR_PAGE_ACCESS_FIELD,
    ),
    pageRequiredRoleForPageAccessField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_REQUIRED_ROLE_FOR_PAGE_ACCESS_FIELD,
      DEFAULT_PAGE_REQUIRED_ROLE_FOR_PAGE_ACCESS_FIELD,
    ),
  };
}

function readHeadConfig(): CmsHeadConfig {
  return {
    pageHeadTitleField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_TITLE_FIELD,
      DEFAULT_PAGE_HEAD_TITLE_FIELD,
    ),
    pageHeadDescriptionField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_DESCRIPTION_FIELD,
      DEFAULT_PAGE_HEAD_DESCRIPTION_FIELD,
    ),
    pageHeadThemeColorField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_THEME_COLOR_FIELD,
      DEFAULT_PAGE_HEAD_THEME_COLOR_FIELD,
    ),
    pageHeadManifestUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_MANIFEST_URL_FIELD,
      DEFAULT_PAGE_HEAD_MANIFEST_URL_FIELD,
    ),
    pageHeadManifestShortNameField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_MANIFEST_SHORT_NAME_FIELD,
      DEFAULT_PAGE_HEAD_MANIFEST_SHORT_NAME_FIELD,
    ),
    pageHeadManifestScreenshotWideUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_MANIFEST_SCREENSHOT_WIDE_URL_FIELD,
      DEFAULT_PAGE_HEAD_MANIFEST_SCREENSHOT_WIDE_URL_FIELD,
    ),
    pageHeadManifestScreenshotNarrowUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_MANIFEST_SCREENSHOT_NARROW_URL_FIELD,
      DEFAULT_PAGE_HEAD_MANIFEST_SCREENSHOT_NARROW_URL_FIELD,
    ),
    pageHeadSplashImageUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_SPLASH_IMAGE_URL_FIELD,
      DEFAULT_PAGE_HEAD_SPLASH_IMAGE_URL_FIELD,
    ),
    pageHeadIconUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_ICON_URL_FIELD,
      DEFAULT_PAGE_HEAD_ICON_URL_FIELD,
    ),
    pageHeadAppleTouchIconUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_APPLE_TOUCH_ICON_URL_FIELD,
      DEFAULT_PAGE_HEAD_APPLE_TOUCH_ICON_URL_FIELD,
    ),
    pageHeadShortcutIconUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_SHORTCUT_ICON_URL_FIELD,
      DEFAULT_PAGE_HEAD_SHORTCUT_ICON_URL_FIELD,
    ),
    pageHeadIconSvgUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_ICON_SVG_URL_FIELD,
      DEFAULT_PAGE_HEAD_ICON_SVG_URL_FIELD,
    ),
    pageHeadIcon16UrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_ICON_16_URL_FIELD,
      DEFAULT_PAGE_HEAD_ICON_16_URL_FIELD,
    ),
    pageHeadIcon32UrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_ICON_32_URL_FIELD,
      DEFAULT_PAGE_HEAD_ICON_32_URL_FIELD,
    ),
    pageHeadIcon180UrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_ICON_180_URL_FIELD,
      DEFAULT_PAGE_HEAD_ICON_180_URL_FIELD,
    ),
    pageHeadIcon192UrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_ICON_192_URL_FIELD,
      DEFAULT_PAGE_HEAD_ICON_192_URL_FIELD,
    ),
    pageHeadIcon512UrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_ICON_512_URL_FIELD,
      DEFAULT_PAGE_HEAD_ICON_512_URL_FIELD,
    ),
    pageHeadMaskIconUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_MASK_ICON_URL_FIELD,
      DEFAULT_PAGE_HEAD_MASK_ICON_URL_FIELD,
    ),
    pageHeadMaskIconColorField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_MASK_ICON_COLOR_FIELD,
      DEFAULT_PAGE_HEAD_MASK_ICON_COLOR_FIELD,
    ),
    pageHeadCanonicalUrlField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_CANONICAL_URL_FIELD,
      DEFAULT_PAGE_HEAD_CANONICAL_URL_FIELD,
    ),
    pageHeadRobotsField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_ROBOTS_FIELD,
      DEFAULT_PAGE_HEAD_ROBOTS_FIELD,
    ),
    pageHeadGeneratorField: sanitizeIdentifier(
      process.env.DIRECTUS_PAGE_HEAD_GENERATOR_FIELD,
      DEFAULT_PAGE_HEAD_GENERATOR_FIELD,
    ),
  };
}

function readCacheConfig(queryConfig: CmsQueryConfig): CmsCacheConfig {
  const explicitKey = (process.env.DIRECTUS_CACHE_KEY ?? "").trim();
  const key = resolveCmsContentCacheKey(queryConfig, explicitKey);
  const keyPrefix = resolveCmsContentCacheKeyPrefix(queryConfig, explicitKey);

  return {
    key,
    keyPrefix,
    allowRuntimeRefresh: asBoolean(
      process.env.DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH,
      DEFAULT_ALLOW_RUNTIME_REFRESH,
    ),
    seedOnMiss: asBoolean(
      process.env.DIRECTUS_CACHE_SEED_ON_MISS,
      DEFAULT_SEED_ON_MISS,
    ),
  };
}

function getRuntimeEnv():
  | {
      CACHE?: D1Database;
      GRAPHQL?: ServiceBindingFetcher;
      SSR_FUNCTIONS?: ServiceBindingFetcher;
    }
  | undefined {
  try {
    return getCloudflareContext().env as {
      CACHE?: D1Database;
      GRAPHQL?: ServiceBindingFetcher;
      SSR_FUNCTIONS?: ServiceBindingFetcher;
    };
  } catch {
    return undefined;
  }
}

function getCacheDatabase(): D1Database | undefined {
  return getRuntimeEnv()?.CACHE;
}

function getGraphQLServiceBinding(): ServiceBindingFetcher | undefined {
  return getRuntimeEnv()?.GRAPHQL;
}

function getSsrFunctionServiceBinding(): ServiceBindingFetcher | undefined {
  return getRuntimeEnv()?.SSR_FUNCTIONS;
}

async function fetchDirectusAccessToken(): Promise<string> {
  const clientId = (process.env.DIRECTUS_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.DIRECTUS_CLIENT_SECRET ?? "").trim();
  const tokenUrl = (
    process.env.DIRECTUS_AUTH_TOKEN_URL ??
    keycloakTokenUrlForRealm(resolveKeycloakRealmFromEnv())
  ).trim();

  if (!clientId || !clientSecret) {
    throw new Error(
      "DIRECTUS_CLIENT_ID and DIRECTUS_CLIENT_SECRET are required for GraphQL bearer token auth.",
    );
  }

  if (!tokenUrl) {
    throw new Error(
      "DIRECTUS_AUTH_TOKEN_URL is required for GraphQL bearer token auth.",
    );
  }

  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && now < cachedAccessToken.expiresAtEpoch) {
    logDebug("token_cache_hit");
    return cachedAccessToken.token;
  }

  if (inFlightAccessTokenRequest) {
    logDebug("token_request_join_inflight");
    return inFlightAccessTokenRequest;
  }

  const tokenRequestPromise = (async () => {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    });

    const audience = (process.env.DIRECTUS_AUTH_AUDIENCE ?? "").trim();
    const scope = (process.env.DIRECTUS_AUTH_SCOPE ?? "").trim();
    const maxAttempts = Math.min(
      5,
      asPositiveInteger(
        process.env.DIRECTUS_TOKEN_REQUEST_MAX_ATTEMPTS,
        DEFAULT_TOKEN_REQUEST_MAX_ATTEMPTS,
      ),
    );
    const retryBaseMs = asPositiveInteger(
      process.env.DIRECTUS_TOKEN_REQUEST_RETRY_BASE_MS,
      DEFAULT_TOKEN_REQUEST_RETRY_BASE_MS,
    );
    const timeoutMs = Math.min(
      60000,
      asPositiveInteger(
        process.env.DIRECTUS_TOKEN_REQUEST_TIMEOUT_MS,
        DEFAULT_TOKEN_REQUEST_TIMEOUT_MS,
      ),
    );
    if (audience) {
      body.set("audience", audience);
    }
    if (scope) {
      body.set("scope", scope);
    }

    logAuthConfigSnapshotOnce({
      tokenUrl,
      maxAttempts,
      retryBaseMs,
      timeoutMs,
      hasAudience: Boolean(audience),
      hasScope: Boolean(scope),
    });

    logDebug("token_request_start", {
      tokenUrl,
      tokenUrlSummary: summarizeUrlForLogs(tokenUrl),
      hasAudience: Boolean(audience),
      hasScope: Boolean(scope),
      timeoutMs,
    });

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await fetch(tokenUrl, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
          cache: "no-store",
          signal: controller.signal,
        });
      } catch (error) {
        const retryable = attempt < maxAttempts;
        logError("token_request_transport_failed", error, {
          tokenUrl,
          tokenUrlSummary: summarizeUrlForLogs(tokenUrl),
          timeoutMs,
          attempt,
          maxAttempts,
          retryable,
        });
        if (retryable) {
          const backoffMs = retryBaseMs * 2 ** (attempt - 1);
          logDebug("token_request_retry_scheduled", {
            nextAttempt: attempt + 1,
            maxAttempts,
            backoffMs,
          });
          await wait(backoffMs);
          continue;
        }
        throw new Error(
          `Token request failed before receiving response from ${summarizeUrlForLogs(tokenUrl)}: ${stringifyError(error)}`,
        );
      } finally {
        clearTimeout(timeout);
      }

      if (!response.ok) {
        const text = await response.text();
        const retryable =
          attempt < maxAttempts && RETRYABLE_TOKEN_STATUS_CODES.has(response.status);

        logError(
          "token_request_failed",
          new Error(`HTTP ${response.status} from ${summarizeUrlForLogs(tokenUrl)}`),
          {
            status: response.status,
            body: text.slice(0, 500),
            tokenUrl,
            tokenUrlSummary: summarizeUrlForLogs(tokenUrl),
            timeoutMs,
            attempt,
            maxAttempts,
            retryable,
          },
        );

        if (retryable) {
          const backoffMs = retryBaseMs * 2 ** (attempt - 1);
          logDebug("token_request_retry_scheduled", {
            nextAttempt: attempt + 1,
            maxAttempts,
            backoffMs,
          });
          await wait(backoffMs);
          continue;
        }

        throw new Error(
          `Token request failed with HTTP ${response.status} from ${summarizeUrlForLogs(tokenUrl)}: ${text || response.statusText}`,
        );
      }

      const payload = (await response.json()) as TokenPayload;
      if (!payload.access_token) {
        throw new Error("Token response did not include access_token.");
      }

      const expiresIn = Math.max(60, Number(payload.expires_in ?? 300));
      cachedAccessToken = {
        token: payload.access_token,
        expiresAtEpoch: now + expiresIn - TOKEN_EXPIRY_SAFETY_SECONDS,
      };
      logDebug("token_request_success", { expiresIn, attempt, maxAttempts });
      return payload.access_token;
    }

    throw new Error("Token request failed after retry attempts.");
  })();

  inFlightAccessTokenRequest = tokenRequestPromise;
  try {
    return await tokenRequestPromise;
  } finally {
    if (inFlightAccessTokenRequest === tokenRequestPromise) {
      inFlightAccessTokenRequest = null;
    }
  }
}

async function buildHeaders(): Promise<{
  headers: HeadersInit;
  authMode: RequestAuthMode;
  hasClientHeaders: boolean;
}> {
  const clientId = (process.env.DIRECTUS_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.DIRECTUS_CLIENT_SECRET ?? "").trim();
  const allowClientHeaderAuthFallback = asBoolean(
    process.env.DIRECTUS_ALLOW_CLIENT_HEADER_AUTH_FALLBACK,
    DEFAULT_ALLOW_CLIENT_HEADER_AUTH_FALLBACK,
  );

  let accessToken: string | null = null;
  try {
    accessToken = await fetchDirectusAccessToken();
  } catch (error) {
    if (!allowClientHeaderAuthFallback || !clientId || !clientSecret) {
      throw error;
    }

    logError("token_request_fallback_to_client_headers", error, {
      allowClientHeaderAuthFallback,
      hasClientId: Boolean(clientId),
      hasClientSecret: Boolean(clientSecret),
    });
  }

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  let authMode: RequestAuthMode = "none";

  if (accessToken) {
    headers.authorization = `Bearer ${accessToken}`;
    authMode = "bearer";
  }

  // Keep legacy pass-through headers for compatibility with existing proxy behavior.
  if (clientId && clientSecret) {
    headers["x-client-id"] = clientId;
    headers["x-client-secret"] = clientSecret;
    if (authMode === "none") {
      authMode = "client-headers-only";
    }
  }

  return {
    headers,
    authMode,
    hasClientHeaders: Boolean(clientId && clientSecret),
  };
}

function buildReadItemsMutation(collection: string): { query: string; fieldName: string } {
  const suffix = collection.replace(/_/g, "");
  if (!identifierPattern.test(suffix)) {
    throw new Error(`Invalid Directus collection name '${collection}'.`);
  }
  const fieldName = `gravitee_directus_api_readitems${suffix.toLowerCase()}`;
  return {
    fieldName,
    query: `
      mutation ReadItems($input: json!) {
        ${fieldName}(input: $input)
      }
    `,
  };
}

function buildReadItemsInput(
  fields: string[],
  filter: Record<string, unknown>,
  options: {
    limit?: number;
    offset?: number;
    sort?: string;
  } = {},
): Record<string, unknown> {
  const limit = Math.max(1, Math.floor(options.limit ?? 1));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));

  const query: Record<string, string> = {
    filter: JSON.stringify(filter),
    limit: String(limit),
    fields: fields.join(","),
  };
  if (offset > 0) {
    query.offset = String(offset);
  }
  if (options.sort) {
    query.sort = options.sort;
  }

  return {
    query,
  };
}

function buildHomepageFilter(config: CmsQueryConfig): Record<string, unknown> {
  const filterClauses: Record<string, unknown>[] = [];
  if (config.useSlugFilter) {
    filterClauses.push({ [config.slugField]: { _eq: config.slug } });
  }
  filterClauses.push({ status: { _eq: "published" } });
  filterClauses.push({ app_id: { _eq: config.appId } });
  if (config.siteKey) {
    filterClauses.push({ site_key: { _eq: config.siteKey } });
  }
  filterClauses.push({ release_channel: { _eq: config.releaseChannel } });
  return { _and: filterClauses };
}

function buildSitemapFilter(config: CmsQueryConfig): { _and: Record<string, unknown>[] } {
  const filterClauses: Record<string, unknown>[] = [
    { status: { _eq: "published" } },
    { app_id: { _eq: config.appId } },
    { release_channel: { _eq: config.releaseChannel } },
  ];
  if (config.siteKey) {
    filterClauses.push({ site_key: { _eq: config.siteKey } });
  }
  return { _and: filterClauses };
}

function normalizeSitemapPath(slug: string): string {
  const normalized = normalizeCmsContentSlug(slug);
  if (!normalized || normalized === "home") {
    return "/";
  }
  return `/${normalized}`;
}

function normalizeIsoDate(value: unknown): string | undefined {
  const candidate = normalizeTrimmedString(value);
  if (!candidate) {
    return undefined;
  }
  const timestamp = Date.parse(candidate);
  if (!Number.isFinite(timestamp)) {
    return undefined;
  }
  return new Date(timestamp).toISOString();
}

function shouldIncludeSitemapRecord(record: Record<string, unknown>, access: CmsAccessConfig): boolean {
  const robots = normalizeTrimmedString(record.head_robots)?.toLowerCase() ?? "";
  if (/(^|[,\s])noindex([,\s]|$)/.test(robots)) {
    return false;
  }
  return !normalizeForceLoginForPageAccess(record[access.pageForceLoginForPageAccessField])
    && !normalizeRequiredRoleForPageAccess(record[access.pageRequiredRoleForPageAccessField]);
}

function shouldBypassGraphQLHttpCache(): boolean {
  return asBoolean(process.env.DIRECTUS_GRAPHQL_HTTP_CACHE_BUST, true);
}

function buildGraphQLRequestTarget(baseTarget: string, attempt: number): string {
  if (!shouldBypassGraphQLHttpCache()) {
    return baseTarget;
  }

  try {
    const parsedTarget = new URL(baseTarget);
    parsedTarget.searchParams.set(
      "_cmsv",
      `${Date.now()}-${attempt}-${Math.random().toString(36).slice(2, 8)}`,
    );
    return parsedTarget.toString();
  } catch {
    return baseTarget;
  }
}

export type ExecuteGraphQLOptions = {
  timeoutMs?: number;
  maxResponseBytes?: number;
  requireJson?: boolean;
  rejectRedirects?: boolean;
  sanitizeErrors?: boolean;
  authorization?: string;
};

export async function executeGraphQL<TData>(
  query: string,
  variables: Record<string, unknown>,
  options: ExecuteGraphQLOptions = {},
): Promise<TData> {
  const configuredEndpoint = (process.env.DIRECTUS_GRAPHQL_ENDPOINT ?? "").trim();
  const serviceBindingTarget =
    configuredEndpoint || DEFAULT_SERVICE_BINDING_ENDPOINT;
  const fallbackTarget = configuredEndpoint || DEFAULT_LOCAL_FALLBACK_ENDPOINT;
  const serviceBinding = getGraphQLServiceBinding();
  const target = serviceBinding ? serviceBindingTarget : fallbackTarget;
  const maxAttempts = Math.min(
    8,
    asPositiveInteger(
      process.env.DIRECTUS_GRAPHQL_REQUEST_MAX_ATTEMPTS,
      DEFAULT_GRAPHQL_REQUEST_MAX_ATTEMPTS,
    ),
  );
  const retryBaseMs = asPositiveInteger(
    process.env.DIRECTUS_GRAPHQL_REQUEST_RETRY_BASE_MS,
    DEFAULT_GRAPHQL_REQUEST_RETRY_BASE_MS,
  );

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const requestAuthorization = typeof options.authorization === "string"
      && /^Bearer\s+\S+$/i.test(options.authorization.trim())
      ? options.authorization.trim()
      : undefined;
    const authHeaders = requestAuthorization
      ? {
          headers: {
            "content-type": "application/json",
            authorization: requestAuthorization,
          },
          authMode: "bearer" as const,
          hasClientHeaders: false,
        }
      : await buildHeaders();
    const requestTarget = buildGraphQLRequestTarget(target, attempt);
    const requestInit: RequestInit = {
      method: "POST",
      headers: {
        ...authHeaders.headers,
        "cache-control": "no-cache, no-store, max-age=0",
        pragma: "no-cache",
        "x-cms-cache-bust": `${Date.now()}-${attempt}`,
      },
      body: JSON.stringify({ query, variables }),
      cache: "no-store",
    };

    logDebug("graphql_request_start", {
      attempt,
      maxAttempts,
      hasServiceBinding: Boolean(serviceBinding),
      target: requestTarget,
      authMode: authHeaders.authMode,
      credentialSource: requestAuthorization ? "user" : "service",
      hasAuthorizationHeader: authHeaders.authMode === "bearer",
      hasClientHeaders: authHeaders.hasClientHeaders,
    });

    let response: Response;
    try {
      response = await fetchGraphQLResponse({
        fetcher: serviceBinding ?? { fetch },
        target: requestTarget,
        init: requestInit,
        timeoutMs: options.timeoutMs,
        rejectRedirects: options.rejectRedirects,
      });
    } catch (error) {
      const transportClass = error instanceof GraphQLTransportError
        ? error.failureClass
        : "transport";
      const redirectStatus = error instanceof GraphQLTransportError
        ? error.status
        : undefined;
      const retryable = transportClass !== "redirect" && attempt < maxAttempts;
      const loggedError = options.sanitizeErrors
        ? new Error(`GraphQL ${transportClass} failure.`)
        : error;
      logError("graphql_request_transport_failed", loggedError, {
        attempt,
        maxAttempts,
        target: requestTarget,
        retryable,
        transportClass,
        ...(redirectStatus === undefined ? {} : { status: redirectStatus }),
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw options.sanitizeErrors
        ? new Error(`GraphQL ${transportClass} failure.`)
        : error instanceof Error ? error : new Error(stringifyError(error));
    }

    logDebug("graphql_response_received", {
      status: response.status,
      attempt,
      maxAttempts,
      credentialSource: requestAuthorization ? "user" : "service",
    });

    if (!response.ok) {
      let body = "";
      if (options.sanitizeErrors) {
        await response.body?.cancel();
      } else {
        body = await response.text();
      }
      const retryableStatus =
        (response.status === 401 && !requestAuthorization)
        || RETRYABLE_GRAPHQL_STATUS_CODES.has(response.status);
      const retryable = retryableStatus && attempt < maxAttempts;

      if (response.status === 401 && !requestAuthorization) {
        // Force next attempt to mint a fresh token.
        cachedAccessToken = null;
      }

      const error = new Error(options.sanitizeErrors
        ? `GraphQL request failed with HTTP ${response.status}.`
        : `GraphQL request failed with HTTP ${response.status}: ${body.slice(0, 400)}`);
      lastError = error;
      logError("graphql_request_failed", error, {
        status: response.status,
        attempt,
        maxAttempts,
        target: requestTarget,
        retryable,
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw error;
    }

    let payload: GraphQLPayload<TData>;
    try {
      payload = JSON.parse(
        await readGraphQLResponseBody(response, options),
      ) as GraphQLPayload<TData>;
    } catch (error) {
      const retryable = attempt < maxAttempts;
      logError(
        "graphql_response_parse_failed",
        options.sanitizeErrors ? new Error("GraphQL response validation failed.") : error,
        {
          attempt,
          maxAttempts,
          target: requestTarget,
          retryable,
        },
      );
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw options.sanitizeErrors
        ? new Error("GraphQL response validation failed.")
        : error instanceof Error ? error : new Error("GraphQL response JSON parse failed.");
    }

    if (payload.errors?.length) {
      const message = options.sanitizeErrors
        ? "GraphQL response contained errors."
        : payload.errors.map((entry) => entry.message).join("; ");
      const retryableError = payload.errors.some((entry) =>
        isTransientGraphQLErrorMessage(entry.message),
      );
      const retryable = retryableError && attempt < maxAttempts;
      const error = new Error(message);
      lastError = error;
      logError("graphql_response_errors", error, {
        attempt,
        maxAttempts,
        count: payload.errors.length,
        retryable,
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw error;
    }

    if (!payload.data) {
      const error = new Error("GraphQL response did not include data.");
      lastError = error;
      const retryable = attempt < maxAttempts;
      logError("graphql_response_missing_data", error, {
        attempt,
        maxAttempts,
        retryable,
      });
      if (retryable) {
        await wait(retryBaseMs * 2 ** (attempt - 1));
        continue;
      }
      throw error;
    }

    return payload.data;
  }

  throw lastError ?? new Error("GraphQL request failed after retry attempts.");
}

function extractRecordsFromResult(rawResult: unknown): Record<string, unknown>[] {
  const parsedResult = parseJsonIfString(rawResult);

  if (Array.isArray(parsedResult)) {
    return parsedResult.filter(isRecord);
  }

  if (!isRecord(parsedResult)) {
    return [];
  }

  const data = parseJsonIfString(parsedResult.data);
  if (Array.isArray(data)) {
    return data.filter(isRecord);
  }
  if (isRecord(data)) {
    return [data];
  }

  const result = parseJsonIfString(parsedResult.result);
  if (Array.isArray(result)) {
    return result.filter(isRecord);
  }
  if (isRecord(result)) {
    return [result];
  }

  return [parsedResult];
}

function extractRecordsFromPayload(
  payload: Record<string, unknown>,
  fieldName: string,
): Record<string, unknown>[] {
  return extractRecordsFromResult(payload[fieldName]);
}

function asSortableNumber(value: unknown, fallback: number): number {
  const text = asOptionalString(value);
  if (!text) {
    return fallback;
  }

  const parsed = Number(text);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return parsed;
}

function toPageBlockLink(value: Record<string, unknown>): PageBlockLink | null {
  const collection = asOptionalString(value.collection)?.trim();
  const item = asOptionalString(value.item)?.trim();
  const slotRaw = asOptionalString(value.slot)?.trim().toLowerCase();
  const parentBlockId = asOptionalString(value.parent_block_id)?.trim();

  if (!collection || !item) {
    return null;
  }

  return {
    id: asOptionalString(value.id) ?? `${collection}:${item}`,
    collection,
    item,
    sort: asSortableNumber(value.sort, Number.MAX_SAFE_INTEGER),
    slot: slotRaw && slotRaw.length > 0 ? slotRaw : undefined,
    parent_block_id: parentBlockId && parentBlockId.length > 0 ? parentBlockId : undefined,
  };
}

function buildCollectionFilter(
  queryConfig: CmsQueryConfig,
  additionalClauses: Record<string, unknown>[],
): Record<string, unknown> {
  const clauses = [...additionalClauses];
  if (queryConfig.siteKey) {
    clauses.push({ site_key: { _eq: queryConfig.siteKey } });
  }
  clauses.push({ release_channel: { _eq: queryConfig.releaseChannel } });
  if (queryConfig.useSlugFilter && queryConfig.slug) {
    clauses.push({ page_slug: { _eq: queryConfig.slug } });
  }
  return { _and: clauses };
}

async function fetchSingleCollectionRecord(
  collection: string,
  fields: string[],
  filter: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const mutation = buildReadItemsMutation(collection);
  const data = await executeGraphQL<Record<string, unknown>>(mutation.query, {
    input: buildReadItemsInput(fields, filter, { limit: 1 }),
  });
  const records = extractRecordsFromPayload(data, mutation.fieldName);
  return records[0] ?? null;
}

async function fetchCollectionRecords(
  collection: string,
  fields: string[],
  filter: Record<string, unknown>,
  options: {
    limit?: number;
    offset?: number;
    sort?: string;
  } = {},
): Promise<Record<string, unknown>[]> {
  const mutation = buildReadItemsMutation(collection);
  const data = await executeGraphQL<Record<string, unknown>>(mutation.query, {
    input: buildReadItemsInput(fields, filter, options),
  });
  return extractRecordsFromPayload(data, mutation.fieldName);
}

async function fetchCollectionRecordsPaged(
  collection: string,
  fields: string[],
  filter: Record<string, unknown>,
  options: {
    pageSize?: number;
    maxPages?: number;
    sort?: string;
  } = {},
): Promise<Record<string, unknown>[]> {
  const pageSize = Math.max(1, Math.min(500, Math.floor(options.pageSize ?? 200)));
  const maxPages = Math.max(1, Math.min(200, Math.floor(options.maxPages ?? 50)));

  const records: Record<string, unknown>[] = [];
  let offset = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const batch = await fetchCollectionRecords(collection, fields, filter, {
      limit: pageSize,
      offset,
      sort: options.sort,
    });
    records.push(...batch);

    if (batch.length < pageSize) {
      break;
    }
    offset += batch.length;
  }

  return records;
}

export async function fetchAppShellArdConfiguration() {
  const { siteKey, releaseChannel } = readQueryConfig();
  const record = await fetchSingleCollectionRecord(CONTENT_ITEMS_COLLECTION, ["content_json"], {
    _and: [
      { status: { _eq: "published" } },
      { content_key: { _eq: ARD_CONTENT_KEY } },
      { site_key: { _eq: siteKey } },
      { release_channel: { _eq: releaseChannel } },
    ],
  });
  return { siteKey, configuration: parseJsonIfString(record?.content_json) };
}

export async function fetchPublishedShellContentItem(contentKey: string): Promise<{ contentJson: unknown } | null> {
  const siteKey = requireNonEmptyEnv("DIRECTUS_CONTENT_SITE_KEY");
  const releaseChannel = requireReleaseChannelEnv("DIRECTUS_CONTENT_RELEASE_CHANNEL");
  const record = await fetchSingleCollectionRecord(CONTENT_ITEMS_COLLECTION, ["content_json"], {
    _and: [
      { status: { _eq: "published" } },
      { content_key: { _eq: contentKey } },
      { site_key: { _eq: siteKey } },
      { release_channel: { _eq: releaseChannel } },
    ],
  });
  return record ? { contentJson: parseJsonIfString(record.content_json) } : null;
}

export function fetchAppShellAndroidAssetLinks(hostname: string) {
  return fetchPublishedShellContentItem(`android-assetlinks:${hostname}`);
}

export function fetchAppShellAppleAssociation(hostname: string) {
  return fetchPublishedShellContentItem(`apple-app-site-association:${hostname}`);
}

export async function fetchPublishedPublicRuntimeServices(services: readonly string[]): Promise<Set<string>> {
  const { siteKey, releaseChannel } = readQueryConfig();
  const records = await fetchCollectionRecordsPaged(
    TEMPLATE_FUNCTIONS_COLLECTION, ["handler_key", "function_config"],
    { _and: [
      { status: { _eq: "published" } },
      { review_status: { _eq: "approved" } },
      { function_kind: { _in: ["runtime", "outbound"] } },
      { release_channel: { _eq: releaseChannel } },
      { handler_key: { _in: services.map(service => `outbound.${service}`) } },
      ...buildGlobalOrSiteScopeFilter(siteKey),
    ] },
    { pageSize: 100, maxPages: 2 },
  );
  const published = new Set<string>();
  for (const record of records) {
    const config = parseJsonIfString(record.function_config);
    const outbound = isRecord(config) && isRecord(config.outbound) ? config.outbound : undefined;
    const service = asOptionalString(outbound?.service);
    if (outbound?.authentication === "service" && service
      && record.handler_key === `outbound.${service}` && services.includes(service)) published.add(service);
  }
  return published;
}

export async function fetchAppShellPublicPage(slug: string): Promise<AppShellSitemapEntry | null> {
  const config = readQueryConfig({ slug });
  if (config.siteKey === "internal") return null;
  const access = readAccessConfig();
  const record = await fetchSingleCollectionRecord(
    config.collection,
    [config.slugField, "head_canonical_url", "head_robots", access.pageForceLoginForPageAccessField,
      access.pageRequiredRoleForPageAccessField, "title", "head_title"],
    { _and: [...buildSitemapFilter(config)._and, { [config.slugField]: { _eq: slug } }] },
  );
  if (!record || !shouldIncludeSitemapRecord(record, access)) return null;
  return {
    slug,
    path: normalizeSitemapPath(slug),
    canonicalUrl: normalizeHeadUrl(record.head_canonical_url),
    title: normalizeTrimmedString(record.head_title) ?? normalizeTrimmedString(record.title),
  };
}

export async function fetchAppShellSitemapEntries(
  { includePageMetadata = false }: { includePageMetadata?: boolean } = {},
): Promise<AppShellSitemapEntry[]> {
  const queryConfig = readQueryConfig();
  const access = readAccessConfig();
  const records = await fetchCollectionRecordsPaged(
    queryConfig.collection,
    [
      "id",
      queryConfig.slugField,
      "date_created",
      "date_updated",
      "head_canonical_url",
      "head_robots",
      access.pageForceLoginForPageAccessField,
      access.pageRequiredRoleForPageAccessField,
      ...(includePageMetadata ? ["title", "head_title", "head_description"] : []),
    ],
    buildSitemapFilter(queryConfig),
    {
      pageSize: asPositiveInteger(process.env.DIRECTUS_SITEMAP_PAGE_SIZE, 500),
      maxPages: asPositiveInteger(process.env.DIRECTUS_SITEMAP_MAX_PAGES, 100),
      sort: queryConfig.slugField,
    },
  );

  const entries = records
    .filter((record) => shouldIncludeSitemapRecord(record, access))
    .map((record): AppShellSitemapEntry | null => {
      const slug = normalizeCmsContentSlug(record[queryConfig.slugField]);
      if (!slug) {
        return null;
      }
      return {
        slug,
        path: normalizeSitemapPath(slug),
        canonicalUrl: normalizeHeadUrl(record.head_canonical_url),
        lastModified:
          normalizeIsoDate(record.date_updated) ?? normalizeIsoDate(record.date_created),
        ...(includePageMetadata && {
          title: normalizeTrimmedString(record.head_title) ?? normalizeTrimmedString(record.title),
          description: normalizeTrimmedString(record.head_description),
        }),
      };
    })
    .filter((entry): entry is AppShellSitemapEntry => entry !== null);

  const byPath = new Map<string, AppShellSitemapEntry>();
  for (const entry of entries) {
    byPath.set(entry.path, entry);
  }
  return Array.from(byPath.values());
}

function dedupeStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter((value) => value.length > 0)));
}

function lookupTemplateValue(
  source: Record<string, unknown>,
  path: string,
): unknown {
  const segments = path.split(".").map((segment) => segment.trim()).filter(Boolean);
  if (segments.length === 0) {
    return undefined;
  }

  let current: unknown = source;
  for (const segment of segments) {
    if (Array.isArray(current) && /^\d+$/.test(segment)) {
      current = current[Number.parseInt(segment, 10)];
      continue;
    }
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

function lookupTemplateValueFromUnknown(source: unknown, path: string): unknown {
  const segments = path.split(".").map((segment) => segment.trim()).filter(Boolean);
  if (segments.length === 0) {
    return source;
  }

  let current: unknown = source;
  for (const segment of segments) {
    if (segment === "this") {
      continue;
    }
    if (Array.isArray(current) && /^\d+$/.test(segment)) {
      current = current[Number.parseInt(segment, 10)];
      continue;
    }
    if (!isRecord(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

type ContentTemplateContext = {
  content: Record<string, unknown>;
  props: Record<string, unknown>;
  system: Record<string, unknown>;
  cms: Record<string, unknown>;
  current?: unknown;
  loop?: Record<string, unknown>;
  parents?: Array<{
    current?: unknown;
    loop?: Record<string, unknown>;
  }>;
};

type ContentTemplatePageContext = {
  content: Record<string, unknown>;
  cms: Record<string, unknown>;
};

const CONTENT_TEMPLATE_TOKEN_PATTERN =
  /\{\{\s*(?:(content|props|system|cms|this)\.)?((?:\.\.\/)*@?[A-Za-z_][A-Za-z0-9_.-]*|(?:\.\.\/)*this|\.)\s*\}\}/g;
const CONTENT_TEMPLATE_LOOKUP_PATTERN = /\{\{\s*lookup\s+([^{}]+?)\s*\}\}/g;
const CONTENT_TEMPLATE_HELPER_PATTERN =
  /\{\{\s*(gt|gte|add|divide|ceil|formatDate)\s+([^{}]+?)\s*\}\}/gi;
const REQUEST_CONTEXT_TEMPLATE_PATTERN = /\{\{[\s\S]*?@root\.(?:page|request)(?:\.|\s|\})/;
const REQUEST_TEMPLATE_PLACEHOLDER_PATTERN =
  /<div\b[^>]*\bdata-cms-request-template="([^"]*)"[^>]*>\s*<\/div>/g;
const CONTENT_TEMPLATE_EACH_START_PATTERN = new RegExp(
  String.raw`\{\{\s*#each\s+([^{}]+?)\s*\}\}`,
  "g",
);
const CONTENT_TEMPLATE_IF_START_PATTERN = new RegExp(
  String.raw`\{\{\s*#(if|unless)\s+([^{}]+?)\s*\}\}`,
  "g",
);
const CONTENT_TEMPLATE_WITH_START_PATTERN = new RegExp(
  String.raw`\{\{\s*#with\s+([^{}]+?)\s*\}\}`,
  "g",
);
const CONTENT_TEMPLATE_BLOCK_CONTROL_PATTERN = new RegExp(
  String.raw`\{\{\s*(#each\s+[^{}]+?|#(?:if|unless)\s+[^{}]+?|#with\s+[^{}]+?|\/(?:each|if|unless|with)|else)\s*\}\}`,
  "g",
);

function parseContentTemplatePathExpression(expression: string): {
  scope: string | undefined;
  path: string;
} {
  const normalized = expression.trim();
  if (normalized === "this") {
    return { scope: "this", path: "" };
  }
  const scoped = normalized.match(/^(content|props|system|cms|this)\.(.+)$/);
  if (scoped) {
    return { scope: scoped[1], path: scoped[2] ?? "" };
  }
  return { scope: undefined, path: normalized };
}

type ContentTemplateConditionOperand =
  | {
      type: "literal";
      value: unknown;
    }
  | {
      type: "path";
      scope: string | undefined;
      path: string;
    };

function unescapeContentTemplateStringLiteral(value: string): string {
  const quote = value.at(0);
  const body = value.slice(1, -1);
  if (quote === '"') {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === "string") {
        return parsed;
      }
    } catch {
      // Fall through to the light unescape path used for single quoted strings.
    }
  }

  return body.replace(/\\(['"\\nrt])/g, (_match, escaped: string) => {
    switch (escaped) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      default:
        return escaped;
    }
  });
}

function normalizeContentTemplateConditionOperandSource(value: string): string {
  return value.trim()
    .replace(/^&quot;([\s\S]*)&quot;$/i, "\"$1\"")
    .replace(/^&#34;([\s\S]*)&#34;$/i, "\"$1\"")
    .replace(/^&#x22;([\s\S]*)&#x22;$/i, "\"$1\"")
    .replace(/^&apos;([\s\S]*)&apos;$/i, "'$1'")
    .replace(/^&#39;([\s\S]*)&#39;$/i, "'$1'")
    .replace(/^&#x27;([\s\S]*)&#x27;$/i, "'$1'");
}

function parseContentTemplateConditionOperand(expression: string): ContentTemplateConditionOperand {
  const normalized = normalizeContentTemplateConditionOperandSource(expression);
  const quote = normalized.at(0);
  if ((quote === '"' || quote === "'") && normalized.endsWith(quote)) {
    return {
      type: "literal",
      value: unescapeContentTemplateStringLiteral(normalized),
    };
  }
  if (normalized === "true") {
    return { type: "literal", value: true };
  }
  if (normalized === "false") {
    return { type: "literal", value: false };
  }
  if (normalized === "null") {
    return { type: "literal", value: null };
  }
  if (normalized === "undefined") {
    return { type: "literal", value: undefined };
  }
  if (/^-?\d+(?:\.\d+)?$/.test(normalized)) {
    return { type: "literal", value: Number(normalized) };
  }

  const { scope, path } = parseContentTemplatePathExpression(normalized);
  return { type: "path", scope, path };
}

function normalizeContentTemplateContextBoolean(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  const normalized = asOptionalString(value)?.trim().toLowerCase();
  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") {
    return false;
  }
  return false;
}

function normalizeContentTemplateSocialAccounts(value: unknown): unknown[] {
  const parsed = parseJsonIfString(value);
  return Array.isArray(parsed) ? parsed : [];
}

function normalizeContentTemplateSocialIconSize(value: unknown): number {
  const rawValue = typeof value === "number" ? value : Number.parseInt(asOptionalString(value) ?? "", 10);
  if (!Number.isFinite(rawValue)) {
    return DEFAULT_SOCIAL_PROFILE_ICON_SIZE;
  }
  return Math.max(1, Math.floor(rawValue));
}

function readSocialProfilesCollection(): string {
  return sanitizeIdentifier(
    process.env.DIRECTUS_SOCIAL_PROFILES_COLLECTION,
    DEFAULT_SOCIAL_PROFILES_COLLECTION,
  );
}

function resolveContentTemplateSocialProfileId(value: unknown): string | undefined {
  const parsed = parseJsonIfString(value);
  if (isRecord(parsed)) {
    return asOptionalString(parsed.id)?.trim() || undefined;
  }
  return asOptionalString(parsed)?.trim() || undefined;
}

function hasContentTemplateSocialProfileFields(value: Record<string, unknown>): boolean {
  return SOCIAL_PROFILE_FIELDS.some((field) => field !== "id" && field in value);
}

function normalizeContentTemplateSocialProfile(
  value: unknown,
): Record<string, unknown> | null {
  const socialProfile = parseJsonIfString(value);
  if (!isRecord(socialProfile)) {
    return null;
  }

  return {
    id: asOptionalString(socialProfile.id),
    accounts: normalizeContentTemplateSocialAccounts(socialProfile.accounts),
    open_in_new_tab: normalizeContentTemplateContextBoolean(
      socialProfile.open_in_new_tab,
    ),
    accessible_label_prefix:
      normalizeTrimmedString(socialProfile.accessible_label_prefix)
      ?? DEFAULT_SOCIAL_PROFILE_LABEL_PREFIX,
    icon_size: normalizeContentTemplateSocialIconSize(socialProfile.icon_size),
    icon_color: normalizeTrimmedString(socialProfile.icon_color) ?? null,
    orientation:
      normalizeTrimmedString(socialProfile.orientation)
      ?? DEFAULT_SOCIAL_PROFILE_ORIENTATION,
  };
}

async function fetchContentTemplateSocialProfileById(
  socialProfileId: string,
): Promise<Record<string, unknown> | null> {
  const collection = readSocialProfilesCollection();
  let lastError: unknown;

  for (const fields of SOCIAL_PROFILE_FALLBACK_FIELD_SETS) {
    try {
      return await fetchSingleCollectionRecord(collection, fields, {
        id: { _eq: socialProfileId },
      });
    } catch (error) {
      lastError = error;
    }
  }

  logError("social_profile_fetch_failed", lastError, {
    collection,
    socialProfileId,
  });
  return null;
}

async function resolveContentTemplateSocialProfile(
  pageRecord: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const socialProfile = parseJsonIfString(pageRecord.social_profile_id);
  const socialProfileRecord = isRecord(socialProfile) ? socialProfile : null;
  const socialProfileId = resolveContentTemplateSocialProfileId(socialProfile);

  if (socialProfileRecord && hasContentTemplateSocialProfileFields(socialProfileRecord)) {
    return normalizeContentTemplateSocialProfile(socialProfileRecord);
  }

  if (socialProfileId) {
    const fetchedSocialProfile = await fetchContentTemplateSocialProfileById(socialProfileId);
    return normalizeContentTemplateSocialProfile(fetchedSocialProfile ?? socialProfileRecord);
  }

  return normalizeContentTemplateSocialProfile(socialProfileRecord);
}

async function buildContentTemplatePageContext(
  pageRecord: Record<string, unknown>,
): Promise<ContentTemplatePageContext> {
  const socialProfile = await resolveContentTemplateSocialProfile(pageRecord);
  const socialProfileId =
    asOptionalString(socialProfile?.id) ??
    resolveContentTemplateSocialProfileId(pageRecord.social_profile_id);

  return {
    content: {
      show_social_in_header: normalizeContentTemplateContextBoolean(
        pageRecord.show_social_in_header,
      ),
      show_social_in_footer: normalizeContentTemplateContextBoolean(
        pageRecord.show_social_in_footer,
      ),
      social_profile_id: socialProfile ?? socialProfileId ?? null,
      social_profile_uuid: socialProfileId ?? null,
      social_profile: socialProfile,
    },
    cms: {
      social_profile: socialProfile,
      social_profiles: socialProfile,
    },
  };
}

function splitContentTemplateHelperArgs(expression: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: string | null = null;
  let escaped = false;
  let parenthesisDepth = 0;

  for (const char of expression) {
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (quote) {
      current += char;
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(") {
      parenthesisDepth += 1;
      current += char;
      continue;
    }
    if (char === ")") {
      parenthesisDepth = Math.max(0, parenthesisDepth - 1);
      current += char;
      continue;
    }
    if (/\s/.test(char) && parenthesisDepth === 0) {
      if (current.trim()) {
        args.push(current.trim());
        current = "";
      }
      continue;
    }
    current += char;
  }

  if (current.trim()) {
    args.push(current.trim());
  }

  return args;
}

function isTruthyContentTemplateValue(value: unknown): boolean {
  const parsed = parseJsonIfString(value);
  if (parsed === null || parsed === undefined) {
    return false;
  }
  if (typeof parsed === "boolean") {
    return parsed;
  }
  if (typeof parsed === "number") {
    return Number.isFinite(parsed) && parsed !== 0;
  }
  if (typeof parsed === "string") {
    const normalized = parsed.trim().toLowerCase();
    if (!normalized) {
      return false;
    }
    return !["0", "false", "no", "off", "null", "undefined"].includes(normalized);
  }
  if (Array.isArray(parsed)) {
    return parsed.length > 0;
  }
  if (isRecord(parsed)) {
    return Object.keys(parsed).length > 0;
  }
  return true;
}

function resolveContentTemplateConditionOperand(
  context: ContentTemplateContext,
  operand: ContentTemplateConditionOperand,
): unknown {
  if (operand.type === "literal") {
    return operand.value;
  }
  return resolveContentTemplateValue(context, operand.scope, operand.path);
}

function isContentTemplateScalarValue(value: unknown): boolean {
  return value === null
    || value === undefined
    || typeof value === "string"
    || typeof value === "number"
    || typeof value === "boolean";
}

function normalizeContentTemplateComparableValue(value: unknown): unknown {
  return parseJsonIfString(value);
}

function areContentTemplateValuesEqual(left: unknown, right: unknown): boolean {
  const normalizedLeft = normalizeContentTemplateComparableValue(left);
  const normalizedRight = normalizeContentTemplateComparableValue(right);
  if (Object.is(normalizedLeft, normalizedRight)) {
    return true;
  }
  if (
    isContentTemplateScalarValue(normalizedLeft)
    && isContentTemplateScalarValue(normalizedRight)
  ) {
    return String(normalizedLeft) === String(normalizedRight);
  }
  return false;
}

function parseContentTemplateDate(value: unknown): Date | undefined {
  if (typeof value !== "string" && typeof value !== "number") {
    return undefined;
  }
  if (typeof value === "string") {
    const dateOnly = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) {
      const year = Number(dateOnly[1]);
      const month = Number(dateOnly[2]);
      const day = Number(dateOnly[3]);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      return parsed.getUTCFullYear() === year
        && parsed.getUTCMonth() === month - 1
        && parsed.getUTCDate() === day
        ? parsed
        : undefined;
    }
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function formatContentTemplateDate(value: unknown, format: unknown): string | undefined {
  const date = parseContentTemplateDate(value);
  if (!date || typeof format !== "string" || !format || format.length > 100) {
    return undefined;
  }
  const monthLong = new Intl.DateTimeFormat("en-US", {
    month: "long",
    timeZone: "UTC",
  }).format(date);
  const monthShort = new Intl.DateTimeFormat("en-US", {
    month: "short",
    timeZone: "UTC",
  }).format(date);
  const tokens: Record<string, string> = {
    YYYY: String(date.getUTCFullYear()).padStart(4, "0"),
    YY: String(date.getUTCFullYear() % 100).padStart(2, "0"),
    MMMM: monthLong,
    MMM: monthShort,
    MM: String(date.getUTCMonth() + 1).padStart(2, "0"),
    M: String(date.getUTCMonth() + 1),
    DD: String(date.getUTCDate()).padStart(2, "0"),
    D: String(date.getUTCDate()),
  };
  return format.replace(/YYYY|MMMM|MMM|MM|YY|M|DD|D/g, (token) => tokens[token] ?? token);
}

function sortContentTemplateValues(collection: unknown, field: unknown): unknown[] | undefined {
  const parsed = parseJsonIfString(collection);
  if (!Array.isArray(parsed) || typeof field !== "string" || !field.trim()) {
    return undefined;
  }
  const fieldPath = field.trim();
  return parsed
    .map((value, index) => ({ value, index }))
    .sort((leftEntry, rightEntry) => {
      const left = lookupTemplateValueFromUnknown(leftEntry.value, fieldPath);
      const right = lookupTemplateValueFromUnknown(rightEntry.value, fieldPath);
      if (left === null || left === undefined) return right === null || right === undefined ? leftEntry.index - rightEntry.index : 1;
      if (right === null || right === undefined) return -1;
      const leftNumber = typeof left === "number" ? left : Number.NaN;
      const rightNumber = typeof right === "number" ? right : Number.NaN;
      if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
        return leftNumber === rightNumber ? leftEntry.index - rightEntry.index : leftNumber - rightNumber;
      }
      const comparison = String(left).localeCompare(String(right), "en", {
        numeric: true,
        sensitivity: "base",
      });
      return comparison === 0 ? leftEntry.index - rightEntry.index : comparison;
    })
    .map(({ value }) => value);
}

function evaluateContentTemplateHelper(
  expression: string,
  context: ContentTemplateContext,
): unknown {
  const normalizedExpression = expression.trim();
  const helperMatch = normalizedExpression.match(
    /^\(\s*([A-Za-z_][A-Za-z0-9_-]*)\s+([\s\S]*?)\s*\)$/,
  ) ?? normalizedExpression.match(
    /^([A-Za-z_][A-Za-z0-9_-]*)\s+([\s\S]*?)$/,
  );
  if (!helperMatch) {
    return undefined;
  }

  const helperName = helperMatch[1]?.toLowerCase();
  const args = splitContentTemplateHelperArgs(helperMatch[2] ?? "");
  const values = args.map((argument) => argument.trim().startsWith("(")
    ? evaluateContentTemplateHelper(argument, context)
    : resolveContentTemplateConditionOperand(
        context,
        parseContentTemplateConditionOperand(argument),
      ));
  if (helperName === "eq" && values.length === 2) {
    return areContentTemplateValuesEqual(values[0], values[1]);
  }
  if ((helperName === "ne" || helperName === "neq") && values.length === 2) {
    return !areContentTemplateValuesEqual(values[0], values[1]);
  }
  if (helperName === "and" && values.length > 0) {
    return values.every(isTruthyContentTemplateValue);
  }
  if (helperName === "or" && values.length > 0) {
    return values.some(isTruthyContentTemplateValue);
  }
  if (helperName === "not" && values.length === 1) {
    return !isTruthyContentTemplateValue(values[0]);
  }
  if (["gt", "gte", "lt", "lte"].includes(helperName ?? "") && values.length === 2) {
    const left = Number(values[0]);
    const right = Number(values[1]);
    if (!Number.isFinite(left) || !Number.isFinite(right)) {
      return false;
    }
    if (helperName === "gt") return left > right;
    if (helperName === "gte") return left >= right;
    if (helperName === "lt") return left < right;
    return left <= right;
  }
  if (helperName === "add" && values.length >= 2) {
    const numbers = values.map(Number);
    return numbers.every(Number.isFinite)
      ? numbers.reduce((total, value) => total + value, 0)
      : undefined;
  }
  if (helperName === "divide" && values.length === 2) {
    const numerator = Number(values[0]);
    const denominator = Number(values[1]);
    return Number.isFinite(numerator) && Number.isFinite(denominator) && denominator !== 0
      ? numerator / denominator
      : undefined;
  }
  if (helperName === "ceil" && values.length === 1) {
    const value = Number(values[0]);
    return Number.isFinite(value) ? Math.ceil(value) : undefined;
  }
  if (helperName === "formatdate" && values.length === 2) {
    return formatContentTemplateDate(values[0], values[1]);
  }
  if (helperName === "sort" && values.length === 2) {
    return sortContentTemplateValues(values[0], values[1]);
  }
  if (helperName === "includes" && values.length === 2) {
    const collection = parseJsonIfString(values[0]);
    if (Array.isArray(collection)) {
      return collection.some((value) => areContentTemplateValuesEqual(value, values[1]));
    }
    return typeof collection === "string" && collection.includes(String(values[1] ?? ""));
  }

  return undefined;
}

function evaluateContentTemplateConditionExpression(
  expression: string,
  context: ContentTemplateContext,
): boolean {
  let normalized = expression.trim();
  let negate = false;
  while (normalized.startsWith("!")) {
    negate = !negate;
    normalized = normalized.slice(1).trim();
  }

  const conditionMatches = normalized.startsWith("(")
    ? isTruthyContentTemplateValue(evaluateContentTemplateHelper(normalized, context))
    : (() => {
        const { scope, path } = parseContentTemplatePathExpression(normalized);
        return isTruthyContentTemplateValue(resolveContentTemplateValue(context, scope, path));
      })();

  return negate ? !conditionMatches : conditionMatches;
}

function normalizeContentTemplateIterable(value: unknown): Array<{
  key: string;
  value: unknown;
}> {
  const parsed = parseJsonIfString(value);
  if (Array.isArray(parsed)) {
    return parsed.map((entry, index) => ({ key: String(index), value: entry }));
  }
  if (isRecord(parsed)) {
    return Object.entries(parsed).map(([key, entry]) => ({ key, value: entry }));
  }
  return [];
}

function findMatchingTemplateBlockClose(templateValue: string, bodyStartIndex: number): {
  closeStart: number;
  closeEnd: number;
} | null {
  const controlPattern = new RegExp(CONTENT_TEMPLATE_BLOCK_CONTROL_PATTERN.source, "g");
  controlPattern.lastIndex = bodyStartIndex;
  let depth = 1;
  let match: RegExpExecArray | null;

  while ((match = controlPattern.exec(templateValue)) !== null) {
    const control = match[1]?.trim() ?? "";
    if (control.startsWith("#each") || control.startsWith("#if") || control.startsWith("#unless") || control.startsWith("#with")) {
      depth += 1;
      continue;
    }
    if (control === "/each" || control === "/if" || control === "/unless" || control === "/with") {
      depth -= 1;
      if (depth === 0) {
        return {
          closeStart: match.index,
          closeEnd: controlPattern.lastIndex,
        };
      }
    }
  }

  return null;
}

function splitTemplateBlockBody(body: string): {
  truthyTemplate: string;
  emptyTemplate: string;
} {
  const controlPattern = new RegExp(CONTENT_TEMPLATE_BLOCK_CONTROL_PATTERN.source, "g");
  let depth = 0;
  let match: RegExpExecArray | null;

  while ((match = controlPattern.exec(body)) !== null) {
    const control = match[1]?.trim() ?? "";
    if (control.startsWith("#each") || control.startsWith("#if") || control.startsWith("#unless") || control.startsWith("#with")) {
      depth += 1;
      continue;
    }
    if (control === "/each" || control === "/if" || control === "/unless" || control === "/with") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (control === "else" && depth === 0) {
      return {
        truthyTemplate: body.slice(0, match.index),
        emptyTemplate: body.slice(controlPattern.lastIndex),
      };
    }
  }

  return {
    truthyTemplate: body,
    emptyTemplate: "",
  };
}

function renderContentTemplateEachBlocks(
  templateValue: string,
  context: ContentTemplateContext,
  depth = 0,
): string {
  if (depth > 20) {
    return templateValue;
  }

  const startPattern = new RegExp(CONTENT_TEMPLATE_EACH_START_PATTERN.source, "g");
  let rendered = "";
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = startPattern.exec(templateValue)) !== null) {
    const close = findMatchingTemplateBlockClose(templateValue, startPattern.lastIndex);
    if (!close) {
      rendered += templateValue.slice(cursor);
      return rendered;
    }

    rendered += templateValue.slice(cursor, match.index);
    const expression = (match[1] ?? "").trim();
    const iterable = expression.startsWith("(")
      ? evaluateContentTemplateHelper(expression, context)
      : (() => {
          const { scope, path } = parseContentTemplatePathExpression(expression);
          return resolveContentTemplateValue(context, scope, path);
        })();
    const rawItems = normalizeContentTemplateIterable(
      iterable,
    );
    const { truthyTemplate, emptyTemplate } = splitTemplateBlockBody(
      templateValue.slice(startPattern.lastIndex, close.closeStart),
    );

    if (rawItems.length > 0) {
      rendered += rawItems.map((item, index) => renderContentTemplateString(
        truthyTemplate,
        {
          ...context,
          current: item.value,
          parents: [
            { current: context.current, loop: context.loop },
            ...(context.parents ?? []),
          ],
          loop: {
            index,
            key: item.key,
            first: index === 0,
            last: index === rawItems.length - 1,
          },
        },
        depth + 1,
      )).join("");
    } else if (emptyTemplate) {
      rendered += renderContentTemplateString(emptyTemplate, context, depth + 1);
    }

    cursor = close.closeEnd;
    startPattern.lastIndex = close.closeEnd;
  }

  rendered += templateValue.slice(cursor);
  return rendered;
}

function renderContentTemplateIfBlocks(
  templateValue: string,
  context: ContentTemplateContext,
  depth = 0,
): string {
  if (depth > 20) {
    return templateValue;
  }

  const startPattern = new RegExp(CONTENT_TEMPLATE_IF_START_PATTERN.source, "g");
  let rendered = "";
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = startPattern.exec(templateValue)) !== null) {
    const close = findMatchingTemplateBlockClose(templateValue, startPattern.lastIndex);
    if (!close) {
      rendered += templateValue.slice(cursor);
      return rendered;
    }

    rendered += templateValue.slice(cursor, match.index);
    const blockKind = match[1] ?? "if";
    const expression = match[2] ?? "";
    const rawConditionMatches = evaluateContentTemplateConditionExpression(expression, context);
    const conditionMatches = blockKind === "unless" ? !rawConditionMatches : rawConditionMatches;
    const { truthyTemplate, emptyTemplate } = splitTemplateBlockBody(
      templateValue.slice(startPattern.lastIndex, close.closeStart),
    );
    rendered += renderContentTemplateString(
      conditionMatches ? truthyTemplate : emptyTemplate,
      context,
      depth + 1,
    );

    cursor = close.closeEnd;
    startPattern.lastIndex = close.closeEnd;
  }

  rendered += templateValue.slice(cursor);
  return rendered;
}

function renderContentTemplateWithBlocks(
  templateValue: string,
  context: ContentTemplateContext,
  depth = 0,
): string {
  if (depth > 20) {
    return templateValue;
  }
  const startPattern = new RegExp(CONTENT_TEMPLATE_WITH_START_PATTERN.source, "g");
  let rendered = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = startPattern.exec(templateValue)) !== null) {
    const close = findMatchingTemplateBlockClose(templateValue, startPattern.lastIndex);
    if (!close) {
      rendered += templateValue.slice(cursor);
      return rendered;
    }
    rendered += templateValue.slice(cursor, match.index);
    const expression = (match[1] ?? "").trim();
    const value = expression.startsWith("(")
      ? evaluateContentTemplateHelper(expression, context)
      : (() => {
          const { scope, path } = parseContentTemplatePathExpression(expression);
          return resolveContentTemplateValue(context, scope, path);
        })();
    const { truthyTemplate, emptyTemplate } = splitTemplateBlockBody(
      templateValue.slice(startPattern.lastIndex, close.closeStart),
    );
    rendered += isTruthyContentTemplateValue(value)
      ? renderContentTemplateString(truthyTemplate, {
          ...context,
          current: value,
          parents: [
            { current: context.current, loop: context.loop },
            ...(context.parents ?? []),
          ],
        }, depth + 1)
      : renderContentTemplateString(emptyTemplate, context, depth + 1);
    cursor = close.closeEnd;
    startPattern.lastIndex = close.closeEnd;
  }
  return rendered + templateValue.slice(cursor);
}

function renderContentTemplateBlocks(
  templateValue: string,
  context: ContentTemplateContext,
  depth = 0,
): string {
  if (depth > 20) {
    return templateValue;
  }
  const starts = [
    { kind: "each", pattern: new RegExp(CONTENT_TEMPLATE_EACH_START_PATTERN.source, "g") },
    { kind: "if", pattern: new RegExp(CONTENT_TEMPLATE_IF_START_PATTERN.source, "g") },
    { kind: "with", pattern: new RegExp(CONTENT_TEMPLATE_WITH_START_PATTERN.source, "g") },
  ].map((candidate) => ({ ...candidate, match: candidate.pattern.exec(templateValue) }))
    .filter((candidate): candidate is typeof candidate & { match: RegExpExecArray } => Boolean(candidate.match))
    .sort((left, right) => left.match.index - right.match.index);
  const start = starts[0];
  if (!start) {
    return templateValue;
  }
  const close = findMatchingTemplateBlockClose(templateValue, start.pattern.lastIndex);
  if (!close) {
    return templateValue;
  }
  const before = templateValue.slice(0, start.match.index);
  const after = templateValue.slice(close.closeEnd);
  const { truthyTemplate, emptyTemplate } = splitTemplateBlockBody(
    templateValue.slice(start.pattern.lastIndex, close.closeStart),
  );
  let replacement = "";

  if (start.kind === "each") {
    const expression = (start.match[1] ?? "").trim();
    const iterable = expression.startsWith("(")
      ? evaluateContentTemplateHelper(expression, context)
      : (() => {
          const { scope, path } = parseContentTemplatePathExpression(expression);
          return resolveContentTemplateValue(context, scope, path);
        })();
    const items = normalizeContentTemplateIterable(iterable);
    replacement = items.length > 0
      ? items.map((item, index) => renderContentTemplateString(truthyTemplate, {
          ...context,
          current: item.value,
          parents: [
            { current: context.current, loop: context.loop },
            ...(context.parents ?? []),
          ],
          loop: {
            index,
            key: item.key,
            first: index === 0,
            last: index === items.length - 1,
          },
        }, depth + 1)).join("")
      : renderContentTemplateString(emptyTemplate, context, depth + 1);
  } else if (start.kind === "with") {
    const expression = (start.match[1] ?? "").trim();
    const value = expression.startsWith("(")
      ? evaluateContentTemplateHelper(expression, context)
      : (() => {
          const { scope, path } = parseContentTemplatePathExpression(expression);
          return resolveContentTemplateValue(context, scope, path);
        })();
    replacement = isTruthyContentTemplateValue(value)
      ? renderContentTemplateString(truthyTemplate, {
          ...context,
          current: value,
          parents: [
            { current: context.current, loop: context.loop },
            ...(context.parents ?? []),
          ],
        }, depth + 1)
      : renderContentTemplateString(emptyTemplate, context, depth + 1);
  } else {
    const blockKind = start.match[1] ?? "if";
    const condition = evaluateContentTemplateConditionExpression(start.match[2] ?? "", context);
    replacement = renderContentTemplateString(
      (blockKind === "unless" ? !condition : condition) ? truthyTemplate : emptyTemplate,
      context,
      depth + 1,
    );
  }

  return renderContentTemplateBlocks(before + replacement + after, context, depth);
}

function buildFallbackContentTemplateSystemContext(): Record<string, unknown> {
  const currentYear = new Date().getFullYear();
  return {
    current_year: currentYear,
    currentYear,
    year: currentYear,
  };
}

function assignNestedTemplateValue(
  target: Record<string, unknown>,
  path: string,
  value: unknown,
): void {
  const segments = path.split(".").map((segment) => segment.trim()).filter(Boolean);
  if (segments.length === 0) {
    return;
  }

  let current = target;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];
    const next = current[segment];
    if (!isRecord(next)) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }

  current[segments[segments.length - 1]] = value;
}

type JavaScriptTemplateFunctionContext = {
  tokenKey: string;
  config: Record<string, unknown>;
  siteKey: string;
  releaseChannel: CmsQueryConfig["releaseChannel"];
  now: string;
  system: Record<string, unknown>;
};

type DynamicWorkerCode = {
  compatibilityDate: string;
  compatibilityFlags?: string[];
  mainModule: string;
  modules: Record<string, string | { js: string }>;
  globalOutbound?: null;
};

type DynamicWorkerEntrypoint = {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};

type DynamicWorkerStub = {
  getEntrypoint: () => DynamicWorkerEntrypoint;
};

type DynamicWorkerLoader = {
  get: (id: string, getCode: () => DynamicWorkerCode | Promise<DynamicWorkerCode>) => DynamicWorkerStub;
  load: (code: DynamicWorkerCode) => DynamicWorkerStub;
};

function isJavaScriptTemplateFunctionKind(functionKind: string): boolean {
  return functionKind === "javascript" || functionKind === "js" || functionKind === "approved_js";
}

function isDynamicWorkerLoader(value: unknown): value is DynamicWorkerLoader {
  return isRecord(value) && typeof value.get === "function" && typeof value.load === "function";
}

function getTemplateFunctionWorkerLoader(): DynamicWorkerLoader | undefined {
  const runtimeEnv = getRuntimeEnv() as Record<string, unknown> | undefined;
  if (!runtimeEnv) {
    return undefined;
  }

  const configuredBinding = (
    process.env.CMS_TEMPLATE_FUNCTION_WORKER_LOADER_BINDING
    ?? "TEMPLATE_FUNCTION_LOADER"
  ).trim();
  const candidates = [
    configuredBinding,
    "TEMPLATE_FUNCTION_LOADER",
    "LOADER",
  ].filter(Boolean);

  for (const bindingName of candidates) {
    const candidate = runtimeEnv[bindingName];
    if (isDynamicWorkerLoader(candidate)) {
      return candidate;
    }
  }

  return undefined;
}

function isTemplateFunctionLocalEvalEnabled(): boolean {
  return asBoolean(process.env.CMS_TEMPLATE_FUNCTION_LOCAL_EVAL_ENABLED, false);
}

function getTemplateFunctionWorkerCompatibilityDate(): string {
  return (
    process.env.CMS_TEMPLATE_FUNCTION_WORKER_COMPATIBILITY_DATE
    ?? process.env.WORKER_COMPATIBILITY_DATE
    ?? "2026-02-17"
  ).trim();
}

function getTemplateFunctionExecutionTimeoutMs(): number {
  return asPositiveInteger(
    process.env.CMS_TEMPLATE_FUNCTION_EXECUTION_TIMEOUT_MS,
    1000,
  );
}

function classifyJavaScriptTemplateFunctionSource(source: string): "function" | "expression" | "body" {
  const trimmed = source.trim();
  const sourceLooksLikeFunction =
    trimmed.startsWith("function")
    || trimmed.startsWith("async function")
    || trimmed.includes("=>");
  if (sourceLooksLikeFunction) {
    return "function";
  }

  const sourceLooksLikeBody =
    trimmed.startsWith("return")
    || trimmed.includes(";")
    || trimmed.includes("\n");
  return sourceLooksLikeBody ? "body" : "expression";
}

function buildTemplateFunctionWorkerModuleSource(functionSource: string): string {
  const source = functionSource.trim();
  const mode = classifyJavaScriptTemplateFunctionSource(source);
  const resolverBody = mode === "function"
    ? `const fn = (${source});
return typeof fn === "function" ? await fn(context) : fn;`
    : mode === "expression"
      ? `return (${source});`
      : `const tokenKey = context.tokenKey;
const config = context.config;
const siteKey = context.siteKey;
const releaseChannel = context.releaseChannel;
const now = context.now;
const system = context.system;
${source}`;

  return `"use strict";

function normalizeResult(value) {
  if (value === undefined) {
    return { isUndefined: true };
  }
  if (typeof value === "bigint") {
    return { value: value.toString() };
  }
  if (value instanceof Date) {
    return { value: value.toISOString() };
  }
  return { value };
}

async function resolve(context) {
${resolverBody}
}

export default {
  async fetch(request) {
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
        status: 405,
        headers: { "content-type": "application/json" },
      });
    }

    try {
      const payload = await request.json();
      const context = payload && typeof payload === "object" && payload.context
        ? payload.context
        : {};
      const result = normalizeResult(await resolve(context));
      return new Response(JSON.stringify({ ok: true, ...result }), {
        headers: { "content-type": "application/json" },
      });
    } catch (error) {
      return new Response(JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : "template_function_failed",
      }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    }
  },
};
`;
}

function stableStringifyForTemplateFunction(value: unknown): string {
  try {
    return JSON.stringify(value, Object.keys(isRecord(value) ? value : {}).sort());
  } catch {
    return String(value);
  }
}

function hashTemplateFunctionWorkerId(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function buildTemplateFunctionWorkerId(
  functionSource: string,
  context: JavaScriptTemplateFunctionContext,
): string {
  const tokenKey = context.tokenKey.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80) || "anonymous";
  const hash = hashTemplateFunctionWorkerId([
    functionSource,
    context.tokenKey,
    context.siteKey,
    context.releaseChannel,
    stableStringifyForTemplateFunction(context.config),
  ].join("\n"));
  return `cms-template-function:${tokenKey}:${hash}`;
}

async function withTemplateFunctionTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`Template function execution exceeded ${timeoutMs}ms.`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

async function executeDynamicWorkerTemplateFunction(
  loader: DynamicWorkerLoader,
  functionSource: string,
  context: JavaScriptTemplateFunctionContext,
): Promise<unknown> {
  const mainModule = "template-function.js";
  const workerId = buildTemplateFunctionWorkerId(functionSource, context);
  const worker = loader.get(workerId, () => ({
    compatibilityDate: getTemplateFunctionWorkerCompatibilityDate(),
    mainModule,
    modules: {
      [mainModule]: buildTemplateFunctionWorkerModuleSource(functionSource),
    },
    globalOutbound: null,
  }));

  const response = await withTemplateFunctionTimeout(
    worker.getEntrypoint().fetch(
      new Request("https://template-function.local/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ context }),
      }),
    ),
    getTemplateFunctionExecutionTimeoutMs(),
  );
  const payload = parseJsonIfString(await response.text());
  const result = isRecord(payload) ? payload : {};

  if (!response.ok || result.ok !== true) {
    throw new Error(asOptionalString(result.error) ?? `Template function worker returned ${response.status}.`);
  }
  if (result.isUndefined === true) {
    return undefined;
  }
  return result.value;
}

async function executeLocalJavaScriptTemplateFunction(
  functionSource: string,
  context: JavaScriptTemplateFunctionContext,
): Promise<unknown> {
  const source = functionSource.trim();
  const mode = classifyJavaScriptTemplateFunctionSource(source);

  if (mode === "function") {
    const runner = new Function(
      "context",
      `"use strict"; const fn = (${source}); return typeof fn === "function" ? fn(context) : fn;`,
    );
    return Promise.resolve(runner(context));
  }

  if (mode === "expression") {
    const runner = new Function("context", `"use strict"; return (${source});`);
    return Promise.resolve(runner(context));
  }

  const runner = new Function(
    "context",
    `"use strict";
const tokenKey = context.tokenKey;
const config = context.config;
const siteKey = context.siteKey;
const releaseChannel = context.releaseChannel;
const now = context.now;
const system = context.system;
${source}`,
  );
  return Promise.resolve(runner(context));
}

async function executeJavaScriptTemplateFunction(
  functionSource: string,
  context: JavaScriptTemplateFunctionContext,
): Promise<unknown> {
  const source = functionSource.trim();
  if (!source) {
    return undefined;
  }

  const loader = getTemplateFunctionWorkerLoader();
  if (loader) {
    return executeDynamicWorkerTemplateFunction(loader, source, context);
  }

  if (isTemplateFunctionLocalEvalEnabled()) {
    return executeLocalJavaScriptTemplateFunction(source, context);
  }

  logDebug("template_function_js_loader_unavailable", {
    tokenKey: context.tokenKey,
    configuredBinding: (
      process.env.CMS_TEMPLATE_FUNCTION_WORKER_LOADER_BINDING
      ?? "TEMPLATE_FUNCTION_LOADER"
    ).trim(),
  });

  return undefined;
}

async function resolveTemplateFunctionValue(
  record: Record<string, unknown>,
  queryConfig: CmsQueryConfig,
  systemContext: Record<string, unknown>,
): Promise<unknown> {
  const functionKind = (asOptionalString(record.function_kind)?.trim().toLowerCase() || "builtin");
  const handlerKey = asOptionalString(record.handler_key)?.trim() || "current_year";
  const reviewStatus = asOptionalString(record.review_status)?.trim().toLowerCase() || "";
  const tokenKey = asOptionalString(record.token_key)?.trim() || "";
  const parsedConfig = parseJsonIfString(record.function_config);
  const functionConfig = isRecord(parsedConfig) ? parsedConfig : {};

  if (functionKind === "outbound" || functionKind === "runtime") {
    if (reviewStatus !== "approved") {
      logDebug("template_function_runtime_not_approved", {
        tokenKey,
        functionKind,
        reviewStatus,
      });
      return undefined;
    }
    const descriptor = createTemplateFunctionRuntimeDescriptor({
      tokenKey,
      functionKind,
      handlerKey,
      functionConfig,
      outputType: asOptionalString(record.output_type),
    });
    if (!descriptor) {
      logDebug("template_function_runtime_invalid_descriptor", {
        tokenKey,
        functionKind,
        handlerKey,
      });
    }
    return descriptor;
  }

  if (functionKind === "builtin") {
    return createTemplateFunctionRuntimeDescriptor({
      tokenKey,
      functionKind,
      handlerKey,
      functionConfig,
      outputType: asOptionalString(record.output_type),
    });
  }

  if (!isJavaScriptTemplateFunctionKind(functionKind)) {
    logDebug("template_function_unsupported_kind", {
      tokenKey: asOptionalString(record.token_key),
      functionKind,
    });
    return undefined;
  }

  if (reviewStatus !== "approved") {
    logDebug("template_function_js_not_approved", {
      tokenKey,
      functionKind,
      reviewStatus,
    });
    return undefined;
  }

  const functionSource = asOptionalString(record.function_source);
  if (!functionSource?.trim()) {
    logDebug("template_function_js_missing_source", {
      tokenKey,
      functionKind,
    });
    return undefined;
  }

  try {
    return await executeJavaScriptTemplateFunction(functionSource, {
      tokenKey,
      config: functionConfig,
      siteKey: queryConfig.siteKey,
      releaseChannel: queryConfig.releaseChannel,
      now: new Date().toISOString(),
      system: systemContext,
    });
  } catch (error) {
    logError("template_function_js_failed", error, {
      tokenKey,
      functionKind,
    });
    return undefined;
  }
}

async function fetchContentTemplateSystemContext(
  queryConfig: CmsQueryConfig,
): Promise<Record<string, unknown>> {
  const systemContext = buildFallbackContentTemplateSystemContext();

  try {
    const records = await fetchCollectionRecordsPaged(
      TEMPLATE_FUNCTIONS_COLLECTION,
      [
        "id",
        "token_key",
        "status",
        "function_kind",
        "handler_key",
        "function_config",
        "function_source",
        "output_type",
        "review_status",
        "site_key",
        "release_channel",
      ],
      {
        _and: [
          { status: { _eq: "published" } },
          { release_channel: { _eq: queryConfig.releaseChannel } },
          ...buildGlobalOrSiteScopeFilter(queryConfig.siteKey),
        ],
      },
      {
        pageSize: 200,
        maxPages: 10,
        sort: "token_key",
      },
    );

    const sortedRecords = [...records].sort((left, right) => {
      const leftSiteKey = asOptionalString(left.site_key)?.trim() ?? "";
      const rightSiteKey = asOptionalString(right.site_key)?.trim() ?? "";
      if (leftSiteKey === rightSiteKey) {
        return (asOptionalString(left.token_key) ?? "").localeCompare(
          asOptionalString(right.token_key) ?? "",
        );
      }
      if (!leftSiteKey) {
        return -1;
      }
      if (!rightSiteKey) {
        return 1;
      }
      return leftSiteKey.localeCompare(rightSiteKey);
    });

    for (const record of sortedRecords) {
      const tokenKey = asOptionalString(record.token_key)?.trim();
      if (!tokenKey?.startsWith("system.")) {
        continue;
      }
      const value = await resolveTemplateFunctionValue(record, queryConfig, systemContext);
      if (value === undefined) {
        continue;
      }
      assignNestedTemplateValue(systemContext, tokenKey.slice("system.".length), value);
    }
  } catch (error) {
    logError("template_functions_fetch_failed", error, {
      collection: TEMPLATE_FUNCTIONS_COLLECTION,
      siteKey: queryConfig.siteKey,
      releaseChannel: queryConfig.releaseChannel,
    });
  }

  return systemContext;
}

function stringifyTemplateValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

function buildContentTemplateRootContext(
  context: ContentTemplateContext,
): Record<string, unknown> {
  const page = isRecord(context.cms.page) ? context.cms.page : {};
  return {
    content: context.content,
    props: context.props,
    system: context.system,
    cms: context.cms,
    page,
    request: {
      path: page.path,
      url: page.url,
      query: isRecord(page.query) ? page.query : {},
      languageCode: page.languageCode,
    },
  };
}

function resolveContentTemplateValue(
  context: ContentTemplateContext,
  scope: string | undefined,
  path: string,
): unknown {
  let parentDepth = 0;
  let normalizedPath = path;
  while (normalizedPath.startsWith("../")) {
    parentDepth += 1;
    normalizedPath = normalizedPath.slice(3);
  }
  const parent = parentDepth > 0 ? context.parents?.[parentDepth - 1] : undefined;
  if (parentDepth > 0) {
    if (!parent) {
      return undefined;
    }
    if (normalizedPath.startsWith("@")) {
      return lookupTemplateValue(parent.loop ?? {}, normalizedPath.slice(1));
    }
    return lookupTemplateValueFromUnknown(parent.current, normalizedPath);
  }
  path = normalizedPath;
  if (path === ".") {
    return context.current;
  }
  if (scope === "this") {
    return lookupTemplateValueFromUnknown(context.current, path);
  }
  if (scope === "props") {
    return lookupTemplateValue(context.props, path);
  }
  if (scope === "content") {
    return lookupTemplateValue(context.content, path);
  }
  if (scope === "system") {
    return lookupTemplateValue(context.system, path);
  }
  if (scope === "cms") {
    return lookupTemplateValue(context.cms, path);
  }
  if (path === "this") {
    return context.current;
  }
  if (path === "@root") {
    return buildContentTemplateRootContext(context);
  }
  if (path.startsWith("@root.")) {
    return lookupTemplateValue(
      buildContentTemplateRootContext(context),
      path.slice("@root.".length),
    );
  }
  if (path.startsWith("@")) {
    return lookupTemplateValue(context.loop ?? {}, path.slice(1));
  }
  if (context.current !== undefined) {
    const currentValue = lookupTemplateValueFromUnknown(context.current, path);
    if (currentValue !== undefined) {
      return currentValue;
    }
  }
  return lookupTemplateValue(context.content, path) ?? lookupTemplateValue(context.props, path);
}

function renderContentTemplateLookupHelpers(
  templateValue: string,
  context: ContentTemplateContext,
): string {
  return templateValue.replace(CONTENT_TEMPLATE_LOOKUP_PATTERN, (_match, rawArgs: string) => {
    const args = splitContentTemplateHelperArgs(rawArgs);
    if (args.length !== 2) {
      return "";
    }
    const sourceOperand = parseContentTemplateConditionOperand(args[0] ?? "");
    const keyOperand = parseContentTemplateConditionOperand(args[1] ?? "");
    const source = resolveContentTemplateConditionOperand(context, sourceOperand);
    const key = stringifyTemplateValue(resolveContentTemplateConditionOperand(context, keyOperand));
    return stringifyTemplateValue(lookupTemplateValueFromUnknown(source, key));
  });
}

function renderContentTemplateHelpers(
  templateValue: string,
  context: ContentTemplateContext,
): string {
  return templateValue.replace(
    CONTENT_TEMPLATE_HELPER_PATTERN,
    (_match, helperName: string, rawArgs: string) => stringifyTemplateValue(
      evaluateContentTemplateHelper(`${helperName} ${rawArgs}`, context),
    ),
  );
}

function renderContentTemplateString(
  templateValue: string,
  context: ContentTemplateContext,
  depth = 0,
): string {
  let rendered = templateValue;

  for (let pass = 0; pass < 3; pass += 1) {
    const next = renderContentTemplateBlocks(rendered, context, depth);
    const withHelpers = renderContentTemplateHelpers(
      renderContentTemplateLookupHelpers(next, context),
      context,
    );
    const replaced = withHelpers.replace(
      CONTENT_TEMPLATE_TOKEN_PATTERN,
      (_match, scope: string | undefined, path: string) => {
        return stringifyTemplateValue(resolveContentTemplateValue(context, scope, path));
      },
    );

    if (replaced === rendered) {
      return replaced;
    }
    rendered = replaced;
  }

  return rendered;
}

function renderContentTemplateHtml(
  templateHtml: string,
  contentJson: Record<string, unknown>,
  propsJson: Record<string, unknown>,
  systemContext: Record<string, unknown>,
  pageContext?: ContentTemplatePageContext,
): string {
  const content = {
    ...contentJson,
    ...(pageContext?.content ?? {}),
  };
  return renderContentTemplateString(templateHtml, {
    content,
    props: propsJson,
    system: systemContext,
    cms: pageContext?.cms ?? {},
    current: content,
  });
}

function renderRequestTemplatePlaceholder(
  templateHtml: string,
  content: Record<string, unknown>,
  props: Record<string, unknown>,
  system: Record<string, unknown>,
  cms: Record<string, unknown>,
): string {
  const encoded = encodeURIComponent(JSON.stringify({
    templateHtml,
    content,
    props,
    system,
    cms,
  }));
  return `<div class="cms-request-template" data-cms-request-template="${encoded}"></div>`;
}

/** Reads an explicitly published page's fixed public runtime projection without caller identity. */
export async function readPublicPageRuntimeData(
  content: AppShellContent,
  service: string,
  path: string,
  query: Record<string, unknown>,
): Promise<unknown> {
  if (!content.siteKey) return undefined;
  for (const [, encoded] of content.renderedHtml.matchAll(REQUEST_TEMPLATE_PLACEHOLDER_PATTERN)) {
    const payload: unknown = JSON.parse(decodeURIComponent(encoded));
    if (!isRecord(payload) || !isRecord(payload.system) || typeof payload.templateHtml !== "string") continue;
    const descriptor = findPublicTemplateFunction(payload.system, payload.templateHtml, service);
    if (!descriptor) continue;
    const binding = getSsrFunctionServiceBinding();
    if (!binding) throw new Error("runtime_binding_unavailable");
    return invokeTemplateFunctionRuntime(binding, {
      version: 1,
      ...descriptor,
      context: {
        siteKey: content.siteKey,
        releaseChannel: content.releaseChannel,
        now: new Date().toISOString(),
        page: { slug: content.slug, path, query, params: {} },
      },
    });
  }
  return undefined;
}

export async function renderRequestContextTemplates(
  html: string,
  page: Record<string, unknown>,
  authorization?: string,
  browserSubscriptionProof?: string,
): Promise<{ html: string; failed: boolean }> {
  if (!html.includes("data-cms-request-template=")) {
    return { html, failed: false };
  }
  const matches = [...html.matchAll(new RegExp(REQUEST_TEMPLATE_PLACEHOLDER_PATTERN.source, "g"))];
  if (matches.length === 0) {
    return { html, failed: false };
  }
  let failed = false;
  const memo = new Map<string, Promise<unknown>>();
  const replacements = await Promise.all(matches.map(async (match) => {
    const encoded = match[1] ?? "";
    try {
      const payload = JSON.parse(decodeURIComponent(encoded)) as unknown;
      if (!isRecord(payload) || typeof payload.templateHtml !== "string") {
        failed = true;
        return "";
      }
      const content = isRecord(payload.content) ? payload.content : {};
      const cmsContext = isRecord(payload.cms) ? payload.cms : {};
      const runtimeSiteKey = asOptionalString(cmsContext.siteKey)?.trim();
      const runtimeReleaseChannel = asOptionalString(cmsContext.releaseChannel)?.trim();
      if (
        !runtimeSiteKey
        || (runtimeReleaseChannel !== "preview" && runtimeReleaseChannel !== "prod")
      ) {
        throw new Error("runtime_scope_unavailable");
      }
      const runtimeBinding = getSsrFunctionServiceBinding();
      const system = await resolveTemplateFunctionRuntimeValues(
        isRecord(payload.system) ? payload.system : {},
        {
          siteKey: runtimeSiteKey,
          releaseChannel: runtimeReleaseChannel,
          page,
          authorization,
          browserSubscriptionProof,
          templateHtml: payload.templateHtml,
        },
        {
          invoke: async (runtimePayload) => {
            if (!runtimeBinding) {
              throw new Error("runtime_binding_unavailable");
            }
            return invokeTemplateFunctionRuntime(runtimeBinding, runtimePayload, {
              timeoutMs: asPositiveInteger(
                process.env.CMS_TEMPLATE_FUNCTION_RUNTIME_TIMEOUT_MS,
                7000,
              ),
              maxResponseBytes: asPositiveInteger(
                process.env.CMS_TEMPLATE_FUNCTION_RUNTIME_MAX_RESPONSE_BYTES,
                1_048_576,
              ),
            });
          },
          logInfo: ({ event, ...details }) => logInfo(event, details),
          logError: ({ event, ...details }) => {
            failed = true;
            logError(event, new Error(details.code ?? "failed"), details);
          },
        },
        memo,
      );
      return renderContentTemplateString(payload.templateHtml, {
        content,
        props: isRecord(payload.props) ? payload.props : {},
        system: isRecord(system) ? system : {},
        cms: {
          ...(isRecord(payload.cms) ? payload.cms : {}),
          page,
        },
        current: content,
      });
    } catch (error) {
      failed = true;
      logError("request_context_template_render_failed", error);
      return "";
    }
  }));
  let rendered = "";
  let cursor = 0;
  matches.forEach((match, index) => {
    const matchIndex = match.index ?? cursor;
    rendered += html.slice(cursor, matchIndex) + replacements[index];
    cursor = matchIndex + match[0].length;
  });
  return { html: rendered + html.slice(cursor), failed };
}

export async function renderRequestContextModuleState(
  html: string,
  page: Record<string, unknown>,
  scope: { siteKey: string; releaseChannel: "preview" | "prod" },
  authorization?: string,
  browserSubscriptionProof?: string,
  { sharedDocument = false }: { sharedDocument?: boolean } = {},
): Promise<string> {
  return renderRequestContextModuleStateCore(
    html,
    {
      ...scope,
      page,
      authorization,
      browserSubscriptionProof,
    },
    {
      invoke: async (runtimePayload) => {
        const runtimeBinding = getSsrFunctionServiceBinding();
        if (!runtimeBinding) throw new Error("runtime_binding_unavailable");
        return invokeTemplateFunctionRuntime(runtimeBinding, runtimePayload, {
          timeoutMs: asPositiveInteger(
            process.env.CMS_TEMPLATE_FUNCTION_RUNTIME_TIMEOUT_MS,
            7000,
          ),
          maxResponseBytes: asPositiveInteger(
            process.env.CMS_TEMPLATE_FUNCTION_RUNTIME_MAX_RESPONSE_BYTES,
            1_048_576,
          ),
        });
      },
      logInfo: ({ event, ...details }) => logInfo(event, details),
      logError: ({ event, ...details }) => logError(
        event,
        new Error(details.code ?? "failed"),
        details,
      ),
    },
    { sharedDocument },
  );
}

export function renderCmsHandlebarsTemplate(
  templateHtml: string,
  content: Record<string, unknown>,
  props: Record<string, unknown> = {},
  cms: Record<string, unknown> = {},
  system: Record<string, unknown> = buildFallbackContentTemplateSystemContext(),
): string {
  return renderContentTemplateString(templateHtml, {
    content,
    props,
    system,
    cms,
    current: content,
  });
}

function renderLayoutTemplateHtmlWithContext(
  templateHtml: string,
  hero: AppShellSection | null,
  sections: AppShellSection[],
  pageContext?: ContentTemplatePageContext,
): string {
  const renderedTemplateHtml = pageContext
    ? renderContentTemplateString(templateHtml, {
        content: pageContext.content,
        props: {},
        system: {},
        cms: pageContext.cms,
      })
    : templateHtml;

  return renderLayoutTemplateHtml(renderedTemplateHtml, hero, sections);
}

type LanguageResolvedContentItem = {
  contentJson: Record<string, unknown>;
  resolvedLanguageCode: string;
  fallbackUsed: boolean;
  sourceContentVersion?: number;
};

const DEFAULT_CONTENT_RESOLVER_GRAPHQL_ACTION =
  "gravitee_cms_content_resolver_api_resolve_content_action_hasura_actions_resolve_content_post";

function readContentResolverGraphqlAction(): string {
  return sanitizeIdentifier(
    process.env.DIRECTUS_CONTENT_RESOLVER_ACTION,
    DEFAULT_CONTENT_RESOLVER_GRAPHQL_ACTION,
  );
}

function asOptionalNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function parseContentResolverItem(value: unknown): {
  id: string;
  result: LanguageResolvedContentItem;
} | null {
  if (!isRecord(value)) {
    return null;
  }

  const id =
    asOptionalString(value.content_item_id)?.trim()
    ?? asOptionalString(value.contentItemId)?.trim()
    ?? asOptionalString(value.id)?.trim();
  if (!id) {
    return null;
  }

  const parsedContent = parseJsonIfString(value.content_json ?? value.contentJson);
  const contentJson = isRecord(parsedContent) ? parsedContent : {};
  const resolvedLanguageCode = normalizeCmsLanguageCode(
    value.resolved_language_code ?? value.resolvedLanguageCode,
  );
  const fallbackUsed =
    value.fallback_used === true
    || value.fallbackUsed === true;

  return {
    id,
    result: {
      contentJson,
      resolvedLanguageCode,
      fallbackUsed,
      sourceContentVersion: asOptionalNumber(
        value.source_content_version ?? value.sourceContentVersion,
      ),
    },
  };
}

function hasTranslatableString(contentJson: Record<string, unknown>): boolean {
  return Object.values(contentJson).some(
    (value) => typeof value === "string" && value.trim().length > 0,
  );
}

function buildSyntheticBlockContentItem(options: {
  collection: string;
  sourceId: string;
  name: string;
  queryConfig: CmsQueryConfig;
  contentJson: Record<string, unknown>;
}): Record<string, unknown> | null {
  if (!hasTranslatableString(options.contentJson)) {
    return null;
  }

  const sourceHash = buildSyntheticSourceHash(options.contentJson);
  const id = buildSyntheticBlockTranslationId(options.collection, options.sourceId);

  return {
    id,
    status: "published",
    content_key: `${options.collection}:${options.sourceId}`,
    name: options.name,
    default_language_code: DEFAULT_LANGUAGE_CODE,
    content_version: buildSyntheticContentVersion(sourceHash),
    source_hash: sourceHash,
    source_kind: "cms_block",
    content_json: options.contentJson,
    site_key: options.queryConfig.siteKey,
    release_channel: options.queryConfig.releaseChannel,
    refresh_target: "both",
  };
}

function buildLanguageResolutionItemMap(
  queryConfig: CmsQueryConfig,
  contentItemMap: Map<string, Record<string, unknown>>,
  richTextMap: Map<string, Record<string, unknown>>,
  heroMap: Map<string, Record<string, unknown>>,
): Map<string, Record<string, unknown>> {
  const languageItemMap = new Map(contentItemMap);

  richTextMap.forEach((record, sourceId) => {
    const body = asOptionalString(record.body);
    const syntheticItem = buildSyntheticBlockContentItem({
      collection: RICH_TEXT_BLOCK_COLLECTION,
      sourceId,
      name: `Rich text block ${sourceId}`,
      queryConfig,
      contentJson: {
        ...(body ? { body } : {}),
      },
    });
    if (syntheticItem) {
      languageItemMap.set(asOptionalString(syntheticItem.id) ?? sourceId, syntheticItem);
    }
  });

  heroMap.forEach((record, sourceId) => {
    const headline = asOptionalString(record.headline);
    const subheadline = asOptionalString(record.subheadline);
    const ctaLabel = asOptionalString(record.cta_label);
    const syntheticItem = buildSyntheticBlockContentItem({
      collection: HERO_BLOCK_COLLECTION,
      sourceId,
      name: `Hero block ${sourceId}`,
      queryConfig,
      contentJson: {
        ...(headline ? { headline } : {}),
        ...(subheadline ? { subheadline } : {}),
        ...(ctaLabel ? { cta_label: ctaLabel } : {}),
      },
    });
    if (syntheticItem) {
      languageItemMap.set(asOptionalString(syntheticItem.id) ?? sourceId, syntheticItem);
    }
  });

  return languageItemMap;
}

async function resolveContentItemsForLanguage(
  queryConfig: CmsQueryConfig,
  contentItems: Map<string, Record<string, unknown>>,
  contentRefs: Map<string, Record<string, unknown>>,
): Promise<Map<string, LanguageResolvedContentItem>> {
  const fallbackMap = new Map<string, LanguageResolvedContentItem>();
  contentItems.forEach((record, id) => {
    const parsedContent = parseJsonIfString(record.content_json);
    const defaultLanguageCode = normalizeCmsLanguageCode(record.default_language_code);
    fallbackMap.set(id, {
      contentJson: isRecord(parsedContent) ? parsedContent : {},
      resolvedLanguageCode: defaultLanguageCode,
      fallbackUsed: queryConfig.languageCode.toLowerCase() !== defaultLanguageCode.toLowerCase(),
      sourceContentVersion: asOptionalNumber(record.content_version),
    });
  });

  if (
    contentItems.size === 0
    || queryConfig.languageCode.toLowerCase() === DEFAULT_LANGUAGE_CODE.toLowerCase()
  ) {
    return fallbackMap;
  }

  const actionName = readContentResolverGraphqlAction();
  const mutation = `
    mutation ResolveCmsContent($input: json!) {
      ${actionName}(input: $input)
    }
  `;
  const input = {
    language: queryConfig.languageCode,
    site_key: queryConfig.siteKey,
    release_channel: queryConfig.releaseChannel,
    page_slug: queryConfig.slug,
    content_items: Array.from(contentItems.values()).map((record) => ({
      id: asOptionalString(record.id),
      content_key: asOptionalString(record.content_key),
      name: asOptionalString(record.name),
      default_language_code: normalizeCmsLanguageCode(record.default_language_code),
      content_version: asOptionalNumber(record.content_version),
      source_hash: asOptionalString(record.source_hash),
      source_kind: asOptionalString(record.source_kind),
      translation_enabled: record.translation_enabled !== false,
      translation_excluded_languages: parseJsonIfString(record.translation_excluded_languages),
      translation_prewarm_languages: parseJsonIfString(record.translation_prewarm_languages),
      translation_rules: parseJsonIfString(record.translation_rules),
      content_json: parseJsonIfString(record.content_json),
    })),
    content_refs: Array.from(contentRefs.values()).map((record) => ({
      id: asOptionalString(record.id),
      content_item_id: asOptionalString(record.content_item_id),
      page_slug: asOptionalString(record.page_slug) ?? queryConfig.slug,
      refresh_target: asOptionalString(record.refresh_target),
    })),
  };

  try {
    const data = await executeGraphQL<Record<string, unknown>>(mutation, {
      input,
    });
    const payload = parseJsonIfString(data[actionName]);
    const rawItems = isRecord(payload) && Array.isArray(payload.items) ? payload.items : [];
    const resolved = new Map(fallbackMap);
    rawItems.forEach((item) => {
      const parsed = parseContentResolverItem(item);
      if (parsed) {
        resolved.set(parsed.id, parsed.result);
      }
    });
    return resolved;
  } catch (error) {
    logError("content_language_resolver_failed", error, {
      languageCode: queryConfig.languageCode,
      itemCount: contentItems.size,
    });
    return fallbackMap;
  }
}

function normalizeContentJson(value: unknown): Record<string, unknown> {
  const parsed = parseJsonIfString(value);
  return isPlainRecord(parsed) ? parsed : {};
}

function normalizeShellWidgetTextContent(
  value: unknown,
  languageCode: string,
): AppShellWidgetTextContent | undefined {
  if (!isPlainRecord(value)) {
    return undefined;
  }

  const contentJson = normalizeContentJson(value.contentJson ?? value.content_json);
  if (Object.keys(contentJson).length === 0) {
    return undefined;
  }

  return {
    contentKey: asOptionalString(value.contentKey ?? value.content_key)?.trim() || undefined,
    requestedLanguageCode: normalizeCmsLanguageCode(
      value.requestedLanguageCode ?? value.requested_language_code ?? languageCode,
    ),
    resolvedLanguageCode: normalizeCmsLanguageCode(
      value.resolvedLanguageCode ?? value.resolved_language_code ?? languageCode,
    ),
    languageFallbackUsed:
      value.languageFallbackUsed === true || value.language_fallback_used === true,
    sourceContentVersion: asOptionalNumber(
      value.sourceContentVersion ?? value.source_content_version,
    ),
    contentJson,
  };
}

function recordSiteKey(value: Record<string, unknown>): string {
  return asOptionalString(value.site_key)?.trim() ?? "";
}

function pickScopedContentItemRecord(
  records: Record<string, unknown>[],
  siteKey: string,
): Record<string, unknown> | null {
  const normalizedSiteKey = siteKey.trim();
  if (normalizedSiteKey) {
    const siteRecord = records.find((record) => recordSiteKey(record) === normalizedSiteKey);
    if (siteRecord) {
      return siteRecord;
    }
  }

  return records.find((record) => recordSiteKey(record) === "") ?? records[0] ?? null;
}

async function fetchShellWidgetTextContent(
  queryConfig: CmsQueryConfig,
): Promise<AppShellWidgetTextContent | undefined> {
  const contentKey = readShellWidgetTextContentKey();
  if (!contentKey) {
    return undefined;
  }

  try {
    const records = await fetchCollectionRecordsPaged(
      CONTENT_ITEMS_COLLECTION,
      [
        "id",
        "status",
        "content_key",
        "name",
        "default_language_code",
        "content_version",
        "content_json",
        "translation_enabled",
        "translation_excluded_languages",
        "translation_prewarm_languages",
        "translation_rules",
        "site_key",
        "release_channel",
        "refresh_target",
      ],
      {
        _and: [
          { status: { _eq: "published" } },
          { content_key: { _eq: contentKey } },
          { release_channel: { _eq: queryConfig.releaseChannel } },
          ...buildGlobalOrSiteScopeFilter(queryConfig.siteKey),
        ],
      },
      {
        pageSize: 10,
        maxPages: 1,
      },
    );
    const record = pickScopedContentItemRecord(records, queryConfig.siteKey);
    const id = record ? asOptionalString(record.id)?.trim() : undefined;
    if (!record || !id) {
      logDebug("shell_widget_text_content_missing", {
        contentKey,
        siteKey: queryConfig.siteKey,
        releaseChannel: queryConfig.releaseChannel,
      });
      return undefined;
    }

    const fallbackContentJson = normalizeContentJson(record.content_json);
    if (Object.keys(fallbackContentJson).length === 0) {
      return undefined;
    }

    const resolvedMap = await resolveContentItemsForLanguage(
      queryConfig,
      new Map([[id, record]]),
      new Map(),
    );
    const resolved = resolvedMap.get(id);

    return {
      contentKey: asOptionalString(record.content_key)?.trim() || contentKey,
      requestedLanguageCode: queryConfig.languageCode,
      resolvedLanguageCode: resolved?.resolvedLanguageCode
        ?? normalizeCmsLanguageCode(record.default_language_code),
      languageFallbackUsed: resolved?.fallbackUsed === true,
      sourceContentVersion: resolved?.sourceContentVersion
        ?? asOptionalNumber(record.content_version),
      contentJson: resolved?.contentJson ?? fallbackContentJson,
    };
  } catch (error) {
    logError("shell_widget_text_content_failed", error, {
      contentKey,
      siteKey: queryConfig.siteKey,
      releaseChannel: queryConfig.releaseChannel,
      languageCode: queryConfig.languageCode,
    });
    return undefined;
  }
}

async function fetchSectionsFromBlockCollections(
  queryConfig: CmsQueryConfig,
  layoutConfig: CmsLayoutConfig,
  pageContext: ContentTemplatePageContext,
  pageId: string,
): Promise<{
  hero: AppShellSection | null;
  sections: AppShellSection[];
  cssParts: string[];
  resolvedLanguageCode: string;
  languageFallbackUsed: boolean;
}> {
  type RenderResult = {
    hero: AppShellSection | null;
    sections: AppShellSection[];
    cssParts?: string[];
  };

  const blockLinks = (
    await fetchCollectionRecordsPaged(
      PAGE_BLOCKS_COLLECTION,
      [
        "id",
        "collection",
        "item",
        "sort",
        "slot",
        "parent_block_id",
        "site_key",
        "release_channel",
        "page_slug",
      ],
      buildCmsPageBlockFilter(queryConfig, pageId),
      {
        pageSize: 200,
        maxPages: 100,
      },
    )
  )
    .map(toPageBlockLink)
    .filter((block): block is PageBlockLink => block !== null)
    .sort((a, b) => {
      if (a.sort !== b.sort) {
        return a.sort - b.sort;
      }
      return a.id.localeCompare(b.id);
    });

  if (blockLinks.length === 0) {
    return {
      hero: null,
      sections: [],
      cssParts: [],
      resolvedLanguageCode: queryConfig.languageCode,
      languageFallbackUsed: false,
    };
  }

  const contentTemplateSystemContext = await fetchContentTemplateSystemContext(queryConfig);

  const richTextIds = dedupeStrings(
    blockLinks
      .filter((block) => block.collection === RICH_TEXT_BLOCK_COLLECTION)
      .map((block) => block.item),
  );
  const richTextIdSet = new Set(richTextIds);
  const contentRefIds = dedupeStrings(
    blockLinks
      .filter((block) => block.collection === CONTENT_REF_BLOCK_COLLECTION)
      .map((block) => block.item),
  );
  const contentRefIdSet = new Set(contentRefIds);
  const heroIds = dedupeStrings(
    blockLinks
      .filter((block) => block.collection === HERO_BLOCK_COLLECTION)
      .map((block) => block.item),
  );
  const heroIdSet = new Set(heroIds);
  const moduleIds = dedupeStrings(
    blockLinks
      .filter((block) => block.collection === MODULE_BLOCK_COLLECTION)
      .map((block) => block.item),
  );
  const moduleIdSet = new Set(moduleIds);
  const templateRefIds = dedupeStrings(
    blockLinks
      .filter((block) => block.collection === TEMPLATE_REF_BLOCK_COLLECTION)
      .map((block) => block.item),
  );
  const templateRefIdSet = new Set(templateRefIds);

  const richTextMap = new Map<string, Record<string, unknown>>();
  if (richTextIds.length > 0) {
    const richTextRecords = await fetchCollectionRecordsPaged(
      RICH_TEXT_BLOCK_COLLECTION,
      ["id", "status", "sort", "body", "site_key", "release_channel", "page_slug", "refresh_target"],
      buildCollectionFilter(queryConfig, [
        { status: { _eq: "published" } },
      ]),
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    richTextRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      if (id && richTextIdSet.has(id)) {
        richTextMap.set(id, record);
      }
    });
  }

  const contentRefMap = new Map<string, Record<string, unknown>>();
  if (contentRefIds.length > 0) {
    const contentRefRecords = await fetchCollectionRecordsPaged(
      CONTENT_REF_BLOCK_COLLECTION,
      [
        "id",
        "status",
        "sort",
        "template_id",
        "template_key",
        "content_item_id",
        "props_json",
        "site_key",
        "release_channel",
        "page_slug",
        "refresh_target",
      ],
      buildCollectionFilter(queryConfig, [
        { status: { _eq: "published" } },
      ]),
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    contentRefRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      if (id && contentRefIdSet.has(id)) {
        contentRefMap.set(id, record);
      }
    });
  }

  const contentItemIds = dedupeStrings(
    Array.from(contentRefMap.values())
      .map((record) => asOptionalString(record.content_item_id)?.trim() ?? ""),
  );
  const contentTemplateIds = dedupeStrings(
    Array.from(contentRefMap.values())
      .map((record) => asOptionalString(record.template_id)?.trim() ?? ""),
  );
  const contentTemplateKeys = dedupeStrings(
    Array.from(contentRefMap.values())
      .map((record) => asOptionalString(record.template_key)?.trim() ?? ""),
  );

  const contentItemMap = new Map<string, Record<string, unknown>>();
  if (contentItemIds.length > 0) {
    const siteScopeClauses = buildGlobalOrSiteScopeFilter(queryConfig.siteKey);
    const contentItemRecords = await fetchCollectionRecordsPaged(
      CONTENT_ITEMS_COLLECTION,
      [
        "id",
        "status",
        "content_key",
        "name",
        "default_language_code",
        "content_version",
        "content_json",
        "site_key",
        "release_channel",
        "refresh_target",
      ],
      {
        _and: [
          { status: { _eq: "published" } },
          { id: { _in: contentItemIds } },
          { release_channel: { _eq: queryConfig.releaseChannel } },
          ...siteScopeClauses,
        ],
      },
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    contentItemRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      if (id) {
        contentItemMap.set(id, record);
      }
    });
  }

  const contentTemplateById = new Map<string, Record<string, unknown>>();
  const contentTemplateByScopedKey = new Map<string, Record<string, unknown>>();
  if (contentTemplateIds.length > 0 || contentTemplateKeys.length > 0) {
    const siteScopeClauses = buildGlobalOrSiteScopeFilter(queryConfig.siteKey);
    const templateIdentityClauses: Record<string, unknown>[] = [];
    if (contentTemplateIds.length > 0) {
      templateIdentityClauses.push({ id: { _in: contentTemplateIds } });
    }
    if (contentTemplateKeys.length > 0) {
      templateIdentityClauses.push({ template_key: { _in: contentTemplateKeys } });
    }
    const contentTemplateRecords = await fetchCollectionRecordsPaged(
      CONTENT_TEMPLATES_COLLECTION,
      [
        "id",
        "status",
        "template_key",
        "name",
        "html_template",
        "css",
        "content_schema",
        "site_key",
        "release_channel",
        "refresh_target",
      ],
      {
        _and: [
          { status: { _eq: "published" } },
          { release_channel: { _eq: queryConfig.releaseChannel } },
          { _or: templateIdentityClauses },
          ...siteScopeClauses,
        ],
      },
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    contentTemplateRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      const templateKey = asOptionalString(record.template_key)?.trim();
      const siteKey = asOptionalString(record.site_key)?.trim() ?? "";
      if (id) {
        contentTemplateById.set(id, record);
      }
      if (templateKey) {
        contentTemplateByScopedKey.set(`${siteKey}:${templateKey}`, record);
      }
    });
  }

  const heroMap = new Map<string, Record<string, unknown>>();
  if (heroIds.length > 0) {
    const heroRecords = await fetchCollectionRecordsPaged(
      HERO_BLOCK_COLLECTION,
      [
        "id",
        "status",
        "sort",
        "headline",
        "subheadline",
        "background_image",
        "cta_label",
        "cta_url",
        "site_key",
        "release_channel",
        "page_slug",
        "refresh_target",
      ],
      buildCollectionFilter(queryConfig, [
        { status: { _eq: "published" } },
      ]),
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    heroRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      if (id && heroIdSet.has(id)) {
        heroMap.set(id, record);
      }
    });
  }

  const languageResolutionItemMap = buildLanguageResolutionItemMap(
    queryConfig,
    contentItemMap,
    richTextMap,
    heroMap,
  );
  const resolvedContentItemMap = await resolveContentItemsForLanguage(
    queryConfig,
    languageResolutionItemMap,
    contentRefMap,
  );

  const moduleMap = new Map<string, Record<string, unknown>>();
  if (moduleIds.length > 0) {
    const moduleRecords = await fetchCollectionRecordsPaged(
      MODULE_BLOCK_COLLECTION,
      [
        "id",
        "status",
        "sort",
        "module_key",
        "props_json",
        "site_key",
        "release_channel",
        "page_slug",
        "refresh_target",
      ],
      buildCollectionFilter(queryConfig, [
        { status: { _eq: "published" } },
      ]),
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    moduleRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      if (id && moduleIdSet.has(id)) {
        moduleMap.set(id, record);
      }
    });
  }

  const serverRenderSources = new Map<string, Record<string, unknown>>();
  const hasServerRenderedSections = Array.from(moduleMap.values()).some(
    (record) => asOptionalString(record.module_key)?.trim() === "server-rendered-section",
  );
  if (hasServerRenderedSections) {
    const registryRecords = await fetchCollectionRecordsPaged(
      MODULES_COLLECTION,
      ["id", "module_key", "status", "site_key", "default_props"],
      {
        _and: [
          { status: { _eq: "published" } },
          { module_key: { _eq: "server-rendered-section" } },
          ...buildGlobalOrSiteScopeFilter(queryConfig.siteKey),
        ],
      },
      { pageSize: 10, maxPages: 2 },
    );
    registryRecords
      .sort((left, right) => {
        const leftSite = asOptionalString(left.site_key)?.trim() ?? "";
        const rightSite = asOptionalString(right.site_key)?.trim() ?? "";
        return Number(Boolean(leftSite)) - Number(Boolean(rightSite));
      })
      .forEach((record) => {
        const defaultProps = parseJsonIfString(record.default_props);
        const sources = isRecord(defaultProps) && isRecord(defaultProps.sources)
          ? defaultProps.sources
          : {};
        Object.entries(sources).forEach(([sourceKey, sourceConfig]) => {
          if (sourceKey.trim() && isRecord(sourceConfig)) {
            serverRenderSources.set(sourceKey.trim(), sourceConfig);
          }
        });
      });
  }

  const templateRefMap = new Map<string, Record<string, unknown>>();
  if (templateRefIds.length > 0) {
    const templateRefRecords = await fetchCollectionRecordsPaged(
      TEMPLATE_REF_BLOCK_COLLECTION,
      [
        "id",
        "status",
        "sort",
        "name",
        "template_key",
        "site_key",
        "release_channel",
        "page_slug",
        "refresh_target",
      ],
      buildCollectionFilter(queryConfig, [
        { status: { _eq: "published" } },
      ]),
      {
        pageSize: 200,
        maxPages: 100,
      },
    );
    templateRefRecords.forEach((record) => {
      const id = asOptionalString(record.id);
      if (id && templateRefIdSet.has(id)) {
        templateRefMap.set(id, record);
      }
    });
  }

  const blockById = new Map<string, PageBlockLink>();
  blockLinks.forEach((block) => {
    blockById.set(block.id, block);
  });

  const childrenByParentId = new Map<string, PageBlockLink[]>();
  const rootBlocks: PageBlockLink[] = [];
  blockLinks.forEach((block) => {
    const parentBlockId = block.parent_block_id;
    if (parentBlockId && parentBlockId !== block.id && blockById.has(parentBlockId)) {
      const siblings = childrenByParentId.get(parentBlockId) ?? [];
      siblings.push(block);
      childrenByParentId.set(parentBlockId, siblings);
      return;
    }
    rootBlocks.push(block);
  });

  rootBlocks.sort((a, b) => {
    if (a.sort !== b.sort) return a.sort - b.sort;
    return a.id.localeCompare(b.id);
  });
  childrenByParentId.forEach((children) => {
    children.sort((a, b) => {
      if (a.sort !== b.sort) return a.sort - b.sort;
      return a.id.localeCompare(b.id);
    });
  });

  const layoutTemplateHtmlCache = new Map<string, string | null>();
  const resolveLayoutTemplateHtmlForKey = async (templateKey: string): Promise<string | null> => {
    const normalizedKey = templateKey.trim();
    if (!normalizedKey) {
      return null;
    }

    const cacheKey = `${queryConfig.siteKey}:${normalizedKey}`;
    if (layoutTemplateHtmlCache.has(cacheKey)) {
      return layoutTemplateHtmlCache.get(cacheKey) ?? null;
    }

    const templateRecord = await fetchLayoutTemplateRecord(layoutConfig, normalizedKey, queryConfig.siteKey);
    const templateHtml = templateRecord
      ? asOptionalString(templateRecord[layoutConfig.htmlField])?.trim() ?? ""
      : "";
    const resolvedHtml = templateHtml.length > 0 ? templateHtml : null;
    layoutTemplateHtmlCache.set(cacheKey, resolvedHtml);
    return resolvedHtml;
  };

  const resolveContentTemplateRecordForRef = (
    record: Record<string, unknown>,
  ): Record<string, unknown> | null => {
    const templateId = asOptionalString(record.template_id)?.trim();
    if (templateId && contentTemplateById.has(templateId)) {
      return contentTemplateById.get(templateId) ?? null;
    }

    const templateKey = asOptionalString(record.template_key)?.trim();
    if (!templateKey) {
      return null;
    }
    return (
      contentTemplateByScopedKey.get(`${queryConfig.siteKey}:${templateKey}`)
      ?? contentTemplateByScopedKey.get(`:${templateKey}`)
      ?? null
    );
  };

  const mergeRenderResult = (
    aggregate: RenderResult,
    next: RenderResult,
  ): RenderResult => {
    const cssParts = dedupeStrings([
      ...(aggregate.cssParts ?? []),
      ...(next.cssParts ?? []),
    ]);
    const merged: RenderResult = {
      hero: aggregate.hero,
      sections: [...aggregate.sections],
      ...(cssParts.length > 0 ? { cssParts } : {}),
    };

    if (next.hero) {
      if (!merged.hero) {
        merged.hero = next.hero;
      } else {
        merged.sections.push(next.hero);
      }
    }

    if (next.sections.length > 0) {
      merged.sections.push(...next.sections);
    }
    return merged;
  };

  const renderBlockTree = async (
    block: PageBlockLink,
    ancestorPath: Set<string>,
  ): Promise<RenderResult> => {
    if (ancestorPath.has(block.id)) {
      logDebug("blocks_fallback_cycle_detected", {
        blockId: block.id,
        collection: block.collection,
      });
      return { hero: null, sections: [] };
    }

    const path = new Set(ancestorPath);
    path.add(block.id);
    const configuredSlot = block.slot;

    if (block.collection === HERO_BLOCK_COLLECTION) {
      const record = heroMap.get(block.item);
      if (!record) {
        return { hero: null, sections: [] };
      }

      if (!configuredSlot) {
        throw new Error(`Block '${block.id}' is missing required slot configuration.`);
      }
      const sectionSlot = configuredSlot;
      const translationItemId = buildSyntheticBlockTranslationId(HERO_BLOCK_COLLECTION, block.item);
      const resolvedContent = resolvedContentItemMap.get(translationItemId);
      const headline = asOptionalString(resolvedContent?.contentJson.headline)
        ?? asOptionalString(record.headline);
      const subheadline = asOptionalString(resolvedContent?.contentJson.subheadline)
        ?? asOptionalString(record.subheadline);
      const ctaLabel = asOptionalString(resolvedContent?.contentJson.cta_label)
        ?? asOptionalString(record.cta_label);
      const heroSection: AppShellSection = {
        ...record,
        id: asOptionalString(record.id) ?? block.item,
        headline,
        subheadline,
        title: headline,
        subtitle: subheadline,
        background_image: normalizeImageSource(record.background_image),
        cta_label: ctaLabel,
        cta_url: asOptionalString(record.cta_url),
        content_item_id: translationItemId,
        content_requested_language_code: queryConfig.languageCode,
        content_resolved_language_code: resolvedContent?.resolvedLanguageCode
          ?? DEFAULT_LANGUAGE_CODE,
        content_language_fallback_used: resolvedContent?.fallbackUsed === true,
        content_source_version: resolvedContent?.sourceContentVersion,
        content_json: resolvedContent?.contentJson ?? {
          ...(asOptionalString(record.headline) ? { headline: asOptionalString(record.headline) } : {}),
          ...(asOptionalString(record.subheadline) ? { subheadline: asOptionalString(record.subheadline) } : {}),
          ...(asOptionalString(record.cta_label) ? { cta_label: asOptionalString(record.cta_label) } : {}),
        },
        slot: sectionSlot,
      };

      if (sectionSlot === "hero") {
        return { hero: heroSection, sections: [] };
      }
      return { hero: null, sections: [heroSection] };
    }

    if (block.collection === RICH_TEXT_BLOCK_COLLECTION) {
      const record = richTextMap.get(block.item);
      if (!record) {
        return { hero: null, sections: [] };
      }
      if (!configuredSlot) {
        throw new Error(`Block '${block.id}' is missing required slot configuration.`);
      }

      const translationItemId = buildSyntheticBlockTranslationId(RICH_TEXT_BLOCK_COLLECTION, block.item);
      const resolvedContent = resolvedContentItemMap.get(translationItemId);
      const body = asOptionalString(resolvedContent?.contentJson.body)
        ?? asOptionalString(record.body);

      return {
        hero: null,
        sections: [
          {
            ...record,
            id: asOptionalString(record.id) ?? block.item,
            body,
            content_item_id: translationItemId,
            content_requested_language_code: queryConfig.languageCode,
            content_resolved_language_code: resolvedContent?.resolvedLanguageCode
              ?? DEFAULT_LANGUAGE_CODE,
            content_language_fallback_used: resolvedContent?.fallbackUsed === true,
            content_source_version: resolvedContent?.sourceContentVersion,
            content_json: resolvedContent?.contentJson ?? {
              ...(asOptionalString(record.body) ? { body: asOptionalString(record.body) } : {}),
            },
            slot: configuredSlot,
          },
        ],
      };
    }

    if (block.collection === CONTENT_REF_BLOCK_COLLECTION) {
      const record = contentRefMap.get(block.item);
      if (!record) {
        return { hero: null, sections: [] };
      }
      if (!configuredSlot) {
        throw new Error(`Block '${block.id}' is missing required slot configuration.`);
      }

      const contentItemId = asOptionalString(record.content_item_id)?.trim();
      const contentItem = contentItemId ? contentItemMap.get(contentItemId) : undefined;
      if (!contentItem) {
        return { hero: null, sections: [] };
      }

      const templateRecord = resolveContentTemplateRecordForRef(record);
      const templateHtml = asOptionalString(templateRecord?.html_template)?.trim() || "{{body_html}}";
      const templateCss = asOptionalString(templateRecord?.css)?.trim();
      const resolvedContent = contentItemId
        ? resolvedContentItemMap.get(contentItemId)
        : undefined;
      const parsedContent = parseJsonIfString(contentItem.content_json);
      const contentJson = resolvedContent?.contentJson ?? (isRecord(parsedContent) ? parsedContent : {});
      const parsedProps = parseJsonIfString(record.props_json);
      const propsJson = isRecord(parsedProps) ? parsedProps : {};
      const templateKey =
        asOptionalString(record.template_key)?.trim()
        || asOptionalString(templateRecord?.template_key)?.trim()
        || "rich-text-body-v1";
      const renderedHtml = (
        REQUEST_CONTEXT_TEMPLATE_PATTERN.test(templateHtml)
        || templateReferencesTemplateFunctionRuntime(
          templateHtml,
          contentTemplateSystemContext,
        )
      )
        ? renderRequestTemplatePlaceholder(
            templateHtml,
            {
              ...contentJson,
              ...(pageContext.content ?? {}),
            },
            propsJson,
            contentTemplateSystemContext,
            pageContext.cms,
          )
        : renderContentTemplateHtml(
            templateHtml,
            contentJson,
            propsJson,
            contentTemplateSystemContext,
            pageContext,
          );

      return {
        hero: null,
        sections: [
          {
            ...record,
            id: asOptionalString(record.id) ?? block.item,
            title: asOptionalString(contentItem.name) ?? asOptionalString(templateRecord?.name),
            body: asOptionalString(contentJson.body_html),
            template_key: templateKey,
            content_item_id: contentItemId,
            content_requested_language_code: queryConfig.languageCode,
            content_resolved_language_code: resolvedContent?.resolvedLanguageCode
              ?? normalizeCmsLanguageCode(contentItem.default_language_code),
            content_language_fallback_used: resolvedContent?.fallbackUsed === true,
            content_source_version: resolvedContent?.sourceContentVersion
              ?? asOptionalNumber(contentItem.content_version),
            content_json: contentJson,
            props_json: propsJson,
            rendered_html: renderedHtml,
            slot: configuredSlot,
          },
        ],
        ...(templateCss ? { cssParts: [templateCss] } : {}),
      };
    }

    if (block.collection === MODULE_BLOCK_COLLECTION) {
      const record = moduleMap.get(block.item);
      if (!record) {
        return { hero: null, sections: [] };
      }
      if (!configuredSlot) {
        throw new Error(`Block '${block.id}' is missing required slot configuration.`);
      }

      const moduleKey = asOptionalString(record.module_key)?.trim();
      if (!moduleKey) {
        return { hero: null, sections: [] };
      }

      const parsedProps = parseJsonIfString(record.props_json);
      const moduleProps = isRecord(parsedProps) ? parsedProps : {};
      const sourceKey = asOptionalString(moduleProps.source)?.trim();
      const resolvedModuleProps = moduleKey === "server-rendered-section" && sourceKey
        ? {
            ...moduleProps,
            __serverRenderSource: serverRenderSources.get(sourceKey),
          }
        : moduleProps;
      const requestAwareModuleProps = attachModuleServerStateDescriptors(
        resolvedModuleProps,
        contentTemplateSystemContext,
      );
      return {
        hero: null,
        sections: [
          {
            ...record,
            id: asOptionalString(record.id) ?? block.item,
            module_key: moduleKey,
            props_json: requestAwareModuleProps,
            slot: configuredSlot,
          },
        ],
      };
    }

    if (block.collection === TEMPLATE_REF_BLOCK_COLLECTION) {
      const record = templateRefMap.get(block.item);
      if (!record) {
        return { hero: null, sections: [] };
      }

      const templateKey = asOptionalString(record.template_key)?.trim();
      if (!templateKey) {
        return { hero: null, sections: [] };
      }

      const children = childrenByParentId.get(block.id) ?? [];
      let nestedResult: RenderResult = { hero: null, sections: [] };
      for (const child of children) {
        const childResult = await renderBlockTree(child, path);
        nestedResult = mergeRenderResult(nestedResult, childResult);
      }

      const templateHtml = await resolveLayoutTemplateHtmlForKey(templateKey);
      if (!templateHtml) {
        throw new Error(
          `Layout template '${templateKey}' for block '${block.id}' is missing or has empty HTML.`,
        );
      }
      const nestedHtml = renderLayoutTemplateHtmlWithContext(
        templateHtml,
        nestedResult.hero,
        nestedResult.sections,
        pageContext,
      );

      if (!configuredSlot) {
        throw new Error(`Block '${block.id}' is missing required slot configuration.`);
      }
      const sectionSlot = configuredSlot;
      const templateSection: AppShellSection = {
        ...record,
        id: asOptionalString(record.id) ?? block.item,
        title: asOptionalString(record.name) ?? templateKey,
        template_key: templateKey,
        rendered_html: nestedHtml,
        slot: sectionSlot,
      };

      if (sectionSlot === "hero") {
        return { hero: templateSection, sections: [] };
      }
      return { hero: null, sections: [templateSection] };
    }

    return { hero: null, sections: [] };
  };

  let result: RenderResult = { hero: null, sections: [] };
  for (const rootBlock of rootBlocks) {
    const blockResult = await renderBlockTree(rootBlock, new Set<string>());
    result = mergeRenderResult(result, blockResult);
  }
  const languageFallbackUsed =
    result.hero?.content_language_fallback_used === true
    || result.sections.some((section) => section.content_language_fallback_used === true);

  return {
    hero: result.hero,
    sections: result.sections,
    cssParts: dedupeStrings(result.cssParts ?? []),
    resolvedLanguageCode: languageFallbackUsed ? DEFAULT_LANGUAGE_CODE : queryConfig.languageCode,
    languageFallbackUsed,
  };
}

async function fetchLayoutTemplateRecord(
  layoutConfig: CmsLayoutConfig,
  templateKey: string,
  siteKey: string,
): Promise<Record<string, unknown> | null> {
  const baseClauses: Record<string, unknown>[] = [
    { [layoutConfig.templateKeyField]: { _eq: templateKey } },
    { status: { _eq: "published" } },
  ];

  if (siteKey) {
    const siteSpecific = await fetchSingleCollectionRecord(layoutConfig.collection, layoutConfig.fields, {
      _and: [...baseClauses, { site_key: { _eq: siteKey } }],
    });
    if (siteSpecific) {
      return siteSpecific;
    }
  }

  return fetchSingleCollectionRecord(layoutConfig.collection, layoutConfig.fields, {
    _and: [...baseClauses, { site_key: { _null: true } }],
  });
}

async function fetchThemePackageRecord(
  themeConfig: CmsThemeConfig,
  themeKey: string,
  siteKey: string,
): Promise<Record<string, unknown> | null> {
  const baseClauses: Record<string, unknown>[] = [
    { [themeConfig.themeKeyField]: { _eq: themeKey } },
    { status: { _eq: "published" } },
  ];

  if (siteKey) {
    const siteSpecific = await fetchSingleCollectionRecord(themeConfig.collection, themeConfig.fields, {
      _and: [...baseClauses, { site_key: { _eq: siteKey } }],
    });
    if (siteSpecific) {
      return siteSpecific;
    }
  }

  return fetchSingleCollectionRecord(themeConfig.collection, themeConfig.fields, {
    _and: [...baseClauses, { site_key: { _null: true } }],
  });
}

async function fetchProfilePreferencesEnabled(
  queryConfig: CmsQueryConfig,
): Promise<boolean> {
  const record = await fetchSingleCollectionRecord(
    "cms_app_sites",
    ["id", "app_id", "site_key", "profile_preferences_enabled"],
    {
      _and: [
        { app_id: { _eq: queryConfig.appId } },
        { site_key: { _eq: queryConfig.siteKey } },
      ],
    },
  );
  return record?.profile_preferences_enabled === true;
}

async function fetchOriginContent(
  queryConfig: CmsQueryConfig,
  cacheConfig: CmsCacheConfig,
): Promise<AppShellContent> {
  const layoutConfig = readLayoutConfig();
  const themeConfig = readThemeConfig();
  const analyticsConfig = readAnalyticsConfig();
  const pageCacheConfig = readPageCacheConfig();
  const accessConfig = readAccessConfig();
  const headConfig = readHeadConfig();
  logDebug("origin_fetch_start", {
    collection: queryConfig.collection,
    slug: queryConfig.slug,
    languageCode: queryConfig.languageCode,
    siteKey: queryConfig.siteKey,
    releaseChannel: queryConfig.releaseChannel,
  });

  const pageMutation = buildReadItemsMutation(queryConfig.collection);
  const requestedPageFields = dedupeStrings([
    ...queryConfig.fields,
    ...CONTENT_TEMPLATE_PAGE_CONTEXT_FIELDS,
    "title",
    "seo_title",
    "seo_description",
    "release_channel",
    layoutConfig.pageLayoutField,
    layoutConfig.pageLayoutChromeField,
    themeConfig.pageThemeField,
    themeConfig.pageThemeModeField,
    themeConfig.pageWidgetDockEnabledField,
    themeConfig.pageThemeSwitcherPositionField,
    themeConfig.pageThemeSwitcherDockDirectionField,
    analyticsConfig.pageGaMeasurementIdField,
    analyticsConfig.pageOpenObserveRumScriptUrlField,
    analyticsConfig.pageOpenObserveRumConfigField,
    pageCacheConfig.pageCacheEnabledField,
    pageCacheConfig.pageCacheBrowserMaxAgeSecondsField,
    pageCacheConfig.pageCacheCdnMaxAgeSecondsField,
    pageCacheConfig.pageCacheStaleWhileRevalidateSecondsField,
    accessConfig.pageForceLoginForPageAccessField,
    accessConfig.pageRequiredRoleForPageAccessField,
    headConfig.pageHeadTitleField,
    headConfig.pageHeadDescriptionField,
    headConfig.pageHeadThemeColorField,
    headConfig.pageHeadManifestUrlField,
    headConfig.pageHeadManifestShortNameField,
    headConfig.pageHeadManifestScreenshotWideUrlField,
    headConfig.pageHeadManifestScreenshotNarrowUrlField,
    headConfig.pageHeadSplashImageUrlField,
    headConfig.pageHeadIconUrlField,
    headConfig.pageHeadAppleTouchIconUrlField,
    headConfig.pageHeadShortcutIconUrlField,
    headConfig.pageHeadIconSvgUrlField,
    headConfig.pageHeadIcon16UrlField,
    headConfig.pageHeadIcon32UrlField,
    headConfig.pageHeadIcon180UrlField,
    headConfig.pageHeadIcon192UrlField,
    headConfig.pageHeadIcon512UrlField,
    headConfig.pageHeadMaskIconUrlField,
    headConfig.pageHeadMaskIconColorField,
    headConfig.pageHeadCanonicalUrlField,
    headConfig.pageHeadRobotsField,
    headConfig.pageHeadGeneratorField,
  ]);
  const optionalPageCacheFields = new Set([
    pageCacheConfig.pageCacheEnabledField,
    pageCacheConfig.pageCacheBrowserMaxAgeSecondsField,
    pageCacheConfig.pageCacheCdnMaxAgeSecondsField,
    pageCacheConfig.pageCacheStaleWhileRevalidateSecondsField,
  ]);
  const optionalManifestFields = new Set([
    headConfig.pageHeadManifestShortNameField,
    headConfig.pageHeadManifestScreenshotWideUrlField,
    headConfig.pageHeadManifestScreenshotNarrowUrlField,
  ]);
  const optionalCompatibilityFields = new Set([
    ...optionalPageCacheFields,
    ...optionalManifestFields,
    ...CONTENT_TEMPLATE_OPTIONAL_PAGE_CONTEXT_FIELDS,
  ]);
  const fallbackPageFieldsWithoutBlocks = dedupeStrings(
    requestedPageFields.filter((field) => field !== "blocks"),
  );
  const fallbackPageFieldsWithoutOptionalCompatibility = dedupeStrings(
    requestedPageFields.filter((field) => !optionalCompatibilityFields.has(field)),
  );
  const fallbackPageFieldsWithoutBlocksAndOptionalCompatibility = dedupeStrings(
    requestedPageFields.filter((field) => field !== "blocks" && !optionalCompatibilityFields.has(field)),
  );
  const retryPageFieldSets = [
    fallbackPageFieldsWithoutOptionalCompatibility,
    fallbackPageFieldsWithoutBlocks,
    fallbackPageFieldsWithoutBlocksAndOptionalCompatibility,
  ].filter((fields, index, candidates) => {
    if (fields.length === 0 || fields.length >= requestedPageFields.length) {
      return false;
    }
    const key = fields.join("\0");
    return candidates.findIndex((candidate) => candidate.join("\0") === key) === index;
  });

  let data: Record<string, unknown> | undefined;
  try {
    data = await executeGraphQL<Record<string, unknown>>(pageMutation.query, {
      input: buildReadItemsInput(requestedPageFields, buildHomepageFilter(queryConfig), {
        limit: 1,
      }),
    });
  } catch (error) {
    let retryError: unknown = error;
    for (const retryFields of retryPageFieldSets) {
      const retryingWithoutBlocks =
        requestedPageFields.includes("blocks") && !retryFields.includes("blocks");
      const retryingWithoutPageCacheFields = [...optionalPageCacheFields].some(
        (field) => requestedPageFields.includes(field) && !retryFields.includes(field),
      );
      const retryingWithoutManifestFields = [...optionalManifestFields].some(
        (field) => requestedPageFields.includes(field) && !retryFields.includes(field),
      );
      const retryingWithoutTemplatePageContextFields = [
        ...CONTENT_TEMPLATE_OPTIONAL_PAGE_CONTEXT_FIELDS,
      ].some((field) => requestedPageFields.includes(field) && !retryFields.includes(field));

      logError("origin_page_query_failed_retrying", retryError, {
        cacheKey: cacheConfig.key,
        slug: queryConfig.slug,
        siteKey: queryConfig.siteKey,
        retryingWithoutBlocks,
        retryingWithoutPageCacheFields,
        retryingWithoutManifestFields,
        retryingWithoutTemplatePageContextFields,
      });

      try {
        data = await executeGraphQL<Record<string, unknown>>(pageMutation.query, {
          input: buildReadItemsInput(retryFields, buildHomepageFilter(queryConfig), {
            limit: 1,
          }),
        });
        logDebug("origin_page_query_retry_success", {
          cacheKey: cacheConfig.key,
          slug: queryConfig.slug,
          siteKey: queryConfig.siteKey,
          retryingWithoutBlocks,
          retryingWithoutPageCacheFields,
          retryingWithoutManifestFields,
          retryingWithoutTemplatePageContextFields,
        });
        break;
      } catch (candidateError) {
        retryError = candidateError;
      }
    }

    if (!data) {
      throw retryError;
    }
  }
  const pageRecords = extractRecordsFromPayload(data, pageMutation.fieldName);
  const record = pageRecords[0] ?? null;

  if (!record) {
    logDebug("origin_fetch_no_record", {
      collection: queryConfig.collection,
      slug: queryConfig.slug,
      siteKey: queryConfig.siteKey,
    });
    throw new Error(`Homepage content not found for slug '${queryConfig.slug}'.`);
  }

  let hero: AppShellSection | null = null;
  let sections = extractHomepageSections(record.blocks);
  let contentTemplateCssParts: string[] = [];
  const contentTemplatePageContext = await buildContentTemplatePageContext(record);
  contentTemplatePageContext.cms.siteKey = queryConfig.siteKey;
  contentTemplatePageContext.cms.releaseChannel = queryConfig.releaseChannel;
  let resolvedLanguageCode = queryConfig.languageCode;
  let languageFallbackUsed = false;
  const relationBlocksWereEmpty = sections.length === 0;
  const hasMissingSlotContext = sections.some((section) => {
    const slot = asOptionalString(section.slot)?.trim();
    const region = asOptionalString(section.region)?.trim();
    return !slot && !region;
  });
  const shouldResolveContentLanguage =
    queryConfig.languageCode.toLowerCase() !== DEFAULT_LANGUAGE_CODE.toLowerCase();
  try {
    const graphBlocks = await fetchSectionsFromBlockCollections(
      queryConfig,
      layoutConfig,
      contentTemplatePageContext,
      asOptionalString(record.id) ?? "",
    );
    const graphBlocksWereEmpty = !graphBlocks.hero && graphBlocks.sections.length === 0;

    if (graphBlocksWereEmpty && !relationBlocksWereEmpty) {
      if (shouldResolveContentLanguage) {
        resolvedLanguageCode = DEFAULT_LANGUAGE_CODE;
        languageFallbackUsed = true;
      }
      logDebug("origin_blocks_graph_fetch_empty_retained_relation_blocks", {
        cacheKey: cacheConfig.key,
        languageCode: queryConfig.languageCode,
        reason: shouldResolveContentLanguage ? "language-resolution" : "empty-graph-blocks",
        relationSections: sections.length,
      });
    } else {
      if (graphBlocks.hero) {
        hero = graphBlocks.hero;
      }
      sections = graphBlocks.sections;
      contentTemplateCssParts = graphBlocks.cssParts;
      resolvedLanguageCode = graphBlocks.resolvedLanguageCode;
      languageFallbackUsed = graphBlocks.languageFallbackUsed;
      logDebug("origin_blocks_graph_fetch_used", {
        cacheKey: cacheConfig.key,
        languageCode: queryConfig.languageCode,
        resolvedLanguageCode,
        languageFallbackUsed,
        reason:
          shouldResolveContentLanguage
            ? "language-resolution"
            : relationBlocksWereEmpty
              ? "empty-relation-blocks"
              : hasMissingSlotContext
                ? "missing-slot-context"
                : "block-collections-authoritative",
        sections: sections.length,
        usedGraphHero: Boolean(graphBlocks.hero),
      });
    }
  } catch (error) {
    logError("origin_blocks_graph_fetch_failed", error, {
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      siteKey: queryConfig.siteKey,
    });
    if (sections.length === 0) {
      throw error;
    }
  }

  const layoutTemplateKey = asOptionalString(record[layoutConfig.pageLayoutField]);
  const layoutChrome = normalizeLayoutChrome(record[layoutConfig.pageLayoutChromeField]);
  const themePackageKey = asOptionalString(record[themeConfig.pageThemeField]);
  const themeMode = normalizeThemeMode(record[themeConfig.pageThemeModeField]);
  const widgetDockEnabled = normalizeWidgetDockEnabled(record[themeConfig.pageWidgetDockEnabledField]);
  const themeSwitcherPosition = normalizeThemeSwitcherPosition(
    record[themeConfig.pageThemeSwitcherPositionField],
  );
  const themeSwitcherDockDirection = normalizeThemeSwitcherDockDirection(
    record[themeConfig.pageThemeSwitcherDockDirectionField],
  );
  if (!themeMode) {
    throw new Error("Required page field 'theme_mode' is missing or invalid.");
  }
  if (!themeSwitcherPosition) {
    throw new Error("Required page field 'theme_switcher_position' is missing or invalid.");
  }
  if (!themeSwitcherDockDirection) {
    throw new Error("Required page field 'theme_switcher_dock_direction' is missing or invalid.");
  }
  if (widgetDockEnabled === undefined) {
    throw new Error("Required page field 'widget_dock_enabled' is missing or invalid.");
  }
  const analyticsGoogleMeasurementId = normalizeGaMeasurementId(
    record[analyticsConfig.pageGaMeasurementIdField],
  );
  const analyticsOpenObserveRumScriptUrl = normalizeOpenObserveRumScriptUrl(
    record[analyticsConfig.pageOpenObserveRumScriptUrlField],
  );
  const analyticsOpenObserveRumConfig = normalizeOpenObserveRumConfig(
    record[analyticsConfig.pageOpenObserveRumConfigField],
  );
  const pageCacheEnabled = normalizePageCacheEnabled(
    record[pageCacheConfig.pageCacheEnabledField],
  );
  const pageCacheBrowserMaxAgeSeconds = normalizePageCacheDurationSeconds(
    record[pageCacheConfig.pageCacheBrowserMaxAgeSecondsField],
    0,
    86400,
  );
  const pageCacheCdnMaxAgeSeconds = normalizePageCacheDurationSeconds(
    record[pageCacheConfig.pageCacheCdnMaxAgeSecondsField],
    60,
    604800,
  );
  const pageCacheStaleWhileRevalidateSeconds = normalizePageCacheDurationSeconds(
    record[pageCacheConfig.pageCacheStaleWhileRevalidateSecondsField],
    300,
    604800,
  );
  const forceLoginForPageAccess = normalizeForceLoginForPageAccess(
    record[accessConfig.pageForceLoginForPageAccessField],
  );
  const requiredRoleForPageAccessRaw = normalizeRequiredRoleForPageAccess(
    record[accessConfig.pageRequiredRoleForPageAccessField],
  );
  const requiredRoleForPageAccess = forceLoginForPageAccess
    ? requiredRoleForPageAccessRaw
    : undefined;
  const headTitle =
    normalizeTrimmedString(record[headConfig.pageHeadTitleField]) ??
    normalizeTrimmedString(record.seo_title) ??
    normalizeTrimmedString(record.title);
  const headDescription =
    normalizeTrimmedString(record[headConfig.pageHeadDescriptionField]) ??
    normalizeTrimmedString(record.seo_description);
  const headThemeColor = normalizeThemeColor(record[headConfig.pageHeadThemeColorField]);
  const headManifestUrl = normalizeHeadUrl(record[headConfig.pageHeadManifestUrlField]);
  const headManifestShortName = normalizeTrimmedString(
    record[headConfig.pageHeadManifestShortNameField],
  );
  const headManifestScreenshotWideUrl = normalizeHeadIconUrl(
    record[headConfig.pageHeadManifestScreenshotWideUrlField],
  );
  const headManifestScreenshotNarrowUrl = normalizeHeadIconUrl(
    record[headConfig.pageHeadManifestScreenshotNarrowUrlField],
  );
  let headSplashImageUrl = normalizeHeadIconUrl(
    record[headConfig.pageHeadSplashImageUrlField],
  );
  if (!headSplashImageUrl) {
    try {
      const splashData = await executeGraphQL<Record<string, unknown>>(pageMutation.query, {
        input: buildReadItemsInput(
          ["id", headConfig.pageHeadSplashImageUrlField],
          buildHomepageFilter(queryConfig),
          { limit: 1 },
        ),
      });
      const splashRecord = extractRecordsFromPayload(
        splashData,
        pageMutation.fieldName,
      )[0];
      headSplashImageUrl = normalizeHeadIconUrl(
        splashRecord?.[headConfig.pageHeadSplashImageUrlField],
      );
      if (headSplashImageUrl) {
        logDebug("origin_splash_field_recovered", {
          cacheKey: cacheConfig.key,
          slug: queryConfig.slug,
          siteKey: queryConfig.siteKey,
        });
      }
    } catch (error) {
      logError("origin_splash_field_recovery_failed", error, {
        cacheKey: cacheConfig.key,
        slug: queryConfig.slug,
        siteKey: queryConfig.siteKey,
      });
    }
  }
  const headIconUrl = normalizeHeadIconUrl(record[headConfig.pageHeadIconUrlField]);
  const headAppleTouchIconUrl = normalizeHeadIconUrl(
    record[headConfig.pageHeadAppleTouchIconUrlField],
  );
  const headShortcutIconUrl = normalizeHeadIconUrl(record[headConfig.pageHeadShortcutIconUrlField]);
  const headIconSvgUrl = normalizeHeadIconUrl(record[headConfig.pageHeadIconSvgUrlField]);
  const headIcon16Url = normalizeHeadIconUrl(record[headConfig.pageHeadIcon16UrlField]);
  const headIcon32Url = normalizeHeadIconUrl(record[headConfig.pageHeadIcon32UrlField]);
  const headIcon180Url = normalizeHeadIconUrl(record[headConfig.pageHeadIcon180UrlField]);
  const headIcon192Url = normalizeHeadIconUrl(record[headConfig.pageHeadIcon192UrlField]);
  const headIcon512Url = normalizeHeadIconUrl(record[headConfig.pageHeadIcon512UrlField]);
  const headMaskIconUrl = normalizeHeadIconUrl(record[headConfig.pageHeadMaskIconUrlField]);
  const headMaskIconColor = normalizeThemeColor(record[headConfig.pageHeadMaskIconColorField]);
  const headCanonicalUrl = normalizeHeadUrl(record[headConfig.pageHeadCanonicalUrlField]);
  const headRobots = normalizeTrimmedString(record[headConfig.pageHeadRobotsField]);
  const headGenerator = normalizeTrimmedString(record[headConfig.pageHeadGeneratorField]);
  if (!layoutTemplateKey) {
    throw new Error("Required page field 'layout_template_key' is missing.");
  }
  if (!themePackageKey) {
    throw new Error("Required page field 'theme_package_key' is missing.");
  }

  const templateRecord = await fetchLayoutTemplateRecord(
    layoutConfig,
    layoutTemplateKey,
    queryConfig.siteKey,
  );
  if (!templateRecord) {
    throw new Error(
      `Layout template '${layoutTemplateKey}' was not found for site '${queryConfig.siteKey}'.`,
    );
  }
  const templateHtml = asOptionalString(templateRecord[layoutConfig.htmlField]);
  const templateCss = asOptionalString(templateRecord[layoutConfig.cssField]);
  if (!templateHtml || templateHtml.trim().length === 0) {
    throw new Error(`Layout template '${layoutTemplateKey}' is missing required HTML content.`);
  }
  const renderedHtml = rewriteAbsoluteDirectusAssetUrls(
    renderLayoutTemplateHtmlWithContext(templateHtml, hero, sections, contentTemplatePageContext),
  );
  const layoutCss = templateCss;

  const themeRecord = await fetchThemePackageRecord(
    themeConfig,
    themePackageKey,
    queryConfig.siteKey,
  );
  if (!themeRecord) {
    throw new Error(
      `Theme package '${themePackageKey}' was not found for site '${queryConfig.siteKey}'.`,
    );
  }
  const lightCssRaw =
    asOptionalString(themeRecord[themeConfig.cssLightField]) ??
    asOptionalString(themeRecord[themeConfig.cssField]) ??
    "";
  const darkCssRaw =
    asOptionalString(themeRecord[themeConfig.cssDarkField]) ??
    asOptionalString(themeRecord[themeConfig.cssField]) ??
    lightCssRaw;

  const lightCss = lightCssRaw.trim();
  const darkCss = darkCssRaw.trim();
  const themeCssLight = lightCss ? rewriteAbsoluteDirectusAssetUrls(lightCss) : undefined;
  const themeCssDark = darkCss ? rewriteAbsoluteDirectusAssetUrls(darkCss) : (themeCssLight ?? undefined);
  const cssParts = [layoutCss, ...contentTemplateCssParts]
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter((value) => value.length > 0);
  const renderedCss =
    cssParts.length > 0 ? rewriteAbsoluteDirectusAssetUrls(cssParts.join("\n\n")) : undefined;
  const shellWidgetText = await fetchShellWidgetTextContent(queryConfig);
  const profilePreferencesEnabled = await fetchProfilePreferencesEnabled(queryConfig);

  const contentHash = buildContentHash({
    hero,
    sections,
    renderedHtml,
    renderedCss,
    themeCssLight,
    themeCssDark,
    languageCode: queryConfig.languageCode,
    resolvedLanguageCode,
    languageFallbackUsed,
    layoutTemplateKey: layoutTemplateKey ?? undefined,
    layoutChrome,
    themePackageKey: themePackageKey ?? undefined,
    themeMode,
    widgetDockEnabled,
    profilePreferencesEnabled,
    shellWidgetText,
    themeSwitcherPosition,
    themeSwitcherDockDirection,
    analyticsGoogleMeasurementId,
    analyticsOpenObserveRumScriptUrl,
    analyticsOpenObserveRumConfig,
    pageCacheEnabled,
    pageCacheBrowserMaxAgeSeconds,
    pageCacheCdnMaxAgeSeconds,
    pageCacheStaleWhileRevalidateSeconds,
    forceLoginForPageAccess,
    requiredRoleForPageAccess,
    headTitle,
    headDescription,
    headThemeColor,
    headManifestUrl,
    headManifestShortName,
    headManifestScreenshotWideUrl,
    headManifestScreenshotNarrowUrl,
    headSplashImageUrl,
    headIconUrl,
    headAppleTouchIconUrl,
    headShortcutIconUrl,
    headIconSvgUrl,
    headIcon16Url,
    headIcon32Url,
    headIcon180Url,
    headIcon192Url,
    headIcon512Url,
    headMaskIconUrl,
    headMaskIconColor,
    headCanonicalUrl,
    headRobots,
    headGenerator,
  });

  return {
    collection: queryConfig.collection,
    siteKey: queryConfig.siteKey,
    slug: queryConfig.slug,
    languageCode: queryConfig.languageCode,
    resolvedLanguageCode,
    languageFallbackUsed,
    releaseChannel: queryConfig.releaseChannel,
    cachePayloadVersion: APP_SHELL_CACHE_PAYLOAD_VERSION,
    hero,
    sections,
    renderedHtml,
    renderedCss,
    themeCssLight,
    themeCssDark,
    layoutTemplateKey: layoutTemplateKey ?? undefined,
    layoutChrome,
    themePackageKey: themePackageKey ?? undefined,
    themeMode,
    widgetDockEnabled,
    profilePreferencesEnabled,
    shellWidgetText,
    themeSwitcherPosition,
    themeSwitcherDockDirection,
    analyticsGoogleMeasurementId,
    analyticsOpenObserveRumScriptUrl,
    analyticsOpenObserveRumConfig,
    pageCacheEnabled,
    pageCacheBrowserMaxAgeSeconds,
    pageCacheCdnMaxAgeSeconds,
    pageCacheStaleWhileRevalidateSeconds,
    forceLoginForPageAccess,
    requiredRoleForPageAccess,
    headTitle,
    headDescription,
    headThemeColor,
    headManifestUrl,
    headManifestShortName,
    headManifestScreenshotWideUrl,
    headManifestScreenshotNarrowUrl,
    headSplashImageUrl,
    headIconUrl,
    headAppleTouchIconUrl,
    headShortcutIconUrl,
    headIconSvgUrl,
    headIcon16Url,
    headIcon32Url,
    headIcon180Url,
    headIcon192Url,
    headIcon512Url,
    headMaskIconUrl,
    headMaskIconColor,
    headCanonicalUrl,
    headRobots,
    headGenerator,
    contentHash,
    fetchedAt: new Date().toISOString(),
    source: "origin",
    cacheKey: cacheConfig.key,
    cacheState: "origin",
  };
}

export async function fetchAppShellOriginContent(
  options: AppShellContentOptions = {},
): Promise<AppShellContent> {
  const queryConfig = readQueryConfig(options);
  const cacheConfig = readCacheConfig(queryConfig);

  try {
    return await fetchOriginContent(queryConfig, cacheConfig);
  } catch (error) {
    logError("origin_fetch_failed", error, {
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      siteKey: queryConfig.siteKey,
    });
    return {
      collection: queryConfig.collection,
      siteKey: queryConfig.siteKey,
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
      resolvedLanguageCode: DEFAULT_LANGUAGE_CODE,
      languageFallbackUsed: queryConfig.languageCode.toLowerCase() !== DEFAULT_LANGUAGE_CODE,
      releaseChannel: queryConfig.releaseChannel,
      hero: null,
      sections: [],
      renderedHtml: "",
      layoutChrome: "carded",
      fetchedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : "Unable to load content from origin.",
      source: "origin",
      cacheKey: cacheConfig.key,
      cacheState: "miss",
    };
  }
}

function sanitizeCachedContent(
  raw: unknown,
  queryConfig: CmsQueryConfig,
  cacheConfig: CmsCacheConfig,
): AppShellContent {
  if (!isRecord(raw)) {
    throw new Error("Cached payload is malformed.");
  }

  const heroCandidate = raw.hero;
  const hero = isRecord(heroCandidate)
    ? normalizeSectionAssetFields(heroCandidate as AppShellSection)
    : null;

  const sectionsCandidate = raw.sections;
  const sections = Array.isArray(sectionsCandidate)
    ? (sectionsCandidate
        .filter(isRecord)
        .map((section) => normalizeSectionAssetFields(section as AppShellSection)) as AppShellSection[])
    : [];

  const fetchedAt = typeof raw.fetchedAt === "string" ? raw.fetchedAt : new Date().toISOString();
  const renderedHtml =
    typeof raw.renderedHtml === "string" ? rewriteAbsoluteDirectusAssetUrls(raw.renderedHtml) : "";
  const renderedCss =
    typeof raw.renderedCss === "string"
      ? rewriteAbsoluteDirectusAssetUrls(raw.renderedCss)
      : undefined;
  const themeCssLight =
    typeof raw.themeCssLight === "string"
      ? rewriteAbsoluteDirectusAssetUrls(raw.themeCssLight)
      : undefined;
  const themeCssDark =
    typeof raw.themeCssDark === "string"
      ? rewriteAbsoluteDirectusAssetUrls(raw.themeCssDark)
      : undefined;
  const layoutTemplateKey =
    typeof raw.layoutTemplateKey === "string" ? raw.layoutTemplateKey : undefined;
  const languageCode = normalizeCmsLanguageCode(raw.languageCode ?? queryConfig.languageCode);
  const resolvedLanguageCode = normalizeCmsLanguageCode(
    raw.resolvedLanguageCode ?? raw.resolved_language_code ?? languageCode,
  );
  const languageFallbackUsed =
    raw.languageFallbackUsed === true || raw.language_fallback_used === true;
  const cachePayloadVersion = asOptionalNumber(
    raw.cachePayloadVersion ?? raw.cache_payload_version,
  ) ?? 0;
  const layoutChrome = normalizeLayoutChrome(raw.layoutChrome);
  const themePackageKey =
    typeof raw.themePackageKey === "string" ? raw.themePackageKey : undefined;
  const themeMode = normalizeThemeMode(raw.themeMode);
  const widgetDockEnabled = normalizeWidgetDockEnabled(raw.widgetDockEnabled);
  const profilePreferencesEnabled = raw.profilePreferencesEnabled === true;
  const shellWidgetText = normalizeShellWidgetTextContent(
    raw.shellWidgetText ?? raw.shell_widget_text,
    languageCode,
  );
  const themeSwitcherPosition = normalizeThemeSwitcherPosition(raw.themeSwitcherPosition);
  const themeSwitcherDockDirection = normalizeThemeSwitcherDockDirection(
    raw.themeSwitcherDockDirection,
  );
  if (!themeMode) {
    throw new Error("Cached payload is missing required field 'themeMode'.");
  }
  if (!themeSwitcherPosition) {
    throw new Error("Cached payload is missing required field 'themeSwitcherPosition'.");
  }
  if (!themeSwitcherDockDirection) {
    throw new Error("Cached payload is missing required field 'themeSwitcherDockDirection'.");
  }
  if (widgetDockEnabled === undefined) {
    throw new Error("Cached payload is missing required field 'widgetDockEnabled'.");
  }
  const analyticsGoogleMeasurementId = normalizeGaMeasurementId(raw.analyticsGoogleMeasurementId);
  const analyticsOpenObserveRumScriptUrl = normalizeOpenObserveRumScriptUrl(
    raw.analyticsOpenObserveRumScriptUrl,
  );
  const analyticsOpenObserveRumConfig = normalizeOpenObserveRumConfig(
    raw.analyticsOpenObserveRumConfig,
  );
  const pageCacheEnabled = normalizePageCacheEnabled(raw.pageCacheEnabled);
  const pageCacheBrowserMaxAgeSeconds = normalizePageCacheDurationSeconds(
    raw.pageCacheBrowserMaxAgeSeconds,
    0,
    86400,
  );
  const pageCacheCdnMaxAgeSeconds = normalizePageCacheDurationSeconds(
    raw.pageCacheCdnMaxAgeSeconds,
    60,
    604800,
  );
  const pageCacheStaleWhileRevalidateSeconds = normalizePageCacheDurationSeconds(
    raw.pageCacheStaleWhileRevalidateSeconds,
    300,
    604800,
  );
  const forceLoginForPageAccess = normalizeForceLoginForPageAccess(raw.forceLoginForPageAccess);
  const requiredRoleForPageAccessRaw = normalizeRequiredRoleForPageAccess(
    raw.requiredRoleForPageAccess,
  );
  const requiredRoleForPageAccess = forceLoginForPageAccess
    ? requiredRoleForPageAccessRaw
    : undefined;
  const legacyHeroTitle = hero ? normalizeTrimmedString(hero.title) : undefined;
  const legacyHeroSubtitle = hero ? normalizeTrimmedString(hero.subtitle) : undefined;
  const legacyHeroBody = hero ? normalizeTrimmedString(hero.body) : undefined;
  const headTitle =
    normalizeTrimmedString(raw.headTitle) ?? legacyHeroSubtitle ?? legacyHeroTitle;
  const headDescription = normalizeTrimmedString(raw.headDescription) ?? legacyHeroBody;
  const headThemeColor = normalizeThemeColor(raw.headThemeColor);
  const headManifestUrl = normalizeHeadUrl(raw.headManifestUrl);
  const headManifestShortName = normalizeTrimmedString(raw.headManifestShortName);
  const headManifestScreenshotWideUrl = normalizeHeadIconUrl(
    raw.headManifestScreenshotWideUrl,
  );
  const headManifestScreenshotNarrowUrl = normalizeHeadIconUrl(
    raw.headManifestScreenshotNarrowUrl,
  );
  const headSplashImageUrl = normalizeHeadIconUrl(raw.headSplashImageUrl);
  const headIconUrl = normalizeHeadIconUrl(raw.headIconUrl);
  const headAppleTouchIconUrl = normalizeHeadIconUrl(raw.headAppleTouchIconUrl);
  const headShortcutIconUrl = normalizeHeadIconUrl(raw.headShortcutIconUrl);
  const headIconSvgUrl = normalizeHeadIconUrl(raw.headIconSvgUrl);
  const headIcon16Url = normalizeHeadIconUrl(raw.headIcon16Url);
  const headIcon32Url = normalizeHeadIconUrl(raw.headIcon32Url);
  const headIcon180Url = normalizeHeadIconUrl(raw.headIcon180Url);
  const headIcon192Url = normalizeHeadIconUrl(raw.headIcon192Url);
  const headIcon512Url = normalizeHeadIconUrl(raw.headIcon512Url);
  const headMaskIconUrl = normalizeHeadIconUrl(raw.headMaskIconUrl);
  const headMaskIconColor = normalizeThemeColor(raw.headMaskIconColor);
  const headCanonicalUrl = normalizeHeadUrl(raw.headCanonicalUrl);
  const headRobots = normalizeTrimmedString(raw.headRobots);
  const headGenerator = normalizeTrimmedString(raw.headGenerator);
  const contentHash =
    typeof raw.contentHash === "string" && raw.contentHash.trim().length > 0
      ? raw.contentHash
      : buildContentHash({
          hero,
          sections,
          renderedHtml,
          renderedCss,
          themeCssLight,
          themeCssDark,
          languageCode,
          resolvedLanguageCode,
          languageFallbackUsed,
          layoutTemplateKey,
          layoutChrome,
          themePackageKey,
          themeMode,
          widgetDockEnabled,
          profilePreferencesEnabled,
          shellWidgetText,
          themeSwitcherPosition,
          themeSwitcherDockDirection,
          analyticsGoogleMeasurementId,
          analyticsOpenObserveRumScriptUrl,
          analyticsOpenObserveRumConfig,
          pageCacheEnabled,
          pageCacheBrowserMaxAgeSeconds,
          pageCacheCdnMaxAgeSeconds,
          pageCacheStaleWhileRevalidateSeconds,
          forceLoginForPageAccess,
          requiredRoleForPageAccess,
          headTitle,
          headDescription,
          headThemeColor,
          headManifestUrl,
          headManifestShortName,
          headManifestScreenshotWideUrl,
          headManifestScreenshotNarrowUrl,
          headSplashImageUrl,
          headIconUrl,
          headAppleTouchIconUrl,
          headShortcutIconUrl,
          headIconSvgUrl,
          headIcon16Url,
          headIcon32Url,
          headIcon180Url,
          headIcon192Url,
          headIcon512Url,
          headMaskIconUrl,
          headMaskIconColor,
          headCanonicalUrl,
          headRobots,
          headGenerator,
        });

  return {
    collection: queryConfig.collection,
    siteKey: queryConfig.siteKey,
    slug: queryConfig.slug,
    languageCode,
    resolvedLanguageCode,
    languageFallbackUsed,
    releaseChannel: queryConfig.releaseChannel,
    cachePayloadVersion,
    hero,
    sections,
    renderedHtml,
    renderedCss,
    themeCssLight,
    themeCssDark,
    layoutTemplateKey,
    layoutChrome,
    themePackageKey,
    themeMode,
    widgetDockEnabled,
    profilePreferencesEnabled,
    shellWidgetText,
    themeSwitcherPosition,
    themeSwitcherDockDirection,
    analyticsGoogleMeasurementId,
    analyticsOpenObserveRumScriptUrl,
    analyticsOpenObserveRumConfig,
    pageCacheEnabled,
    pageCacheBrowserMaxAgeSeconds,
    pageCacheCdnMaxAgeSeconds,
    pageCacheStaleWhileRevalidateSeconds,
    forceLoginForPageAccess,
    requiredRoleForPageAccess,
    headTitle,
    headDescription,
    headThemeColor,
    headManifestUrl,
    headManifestShortName,
    headManifestScreenshotWideUrl,
    headManifestScreenshotNarrowUrl,
    headSplashImageUrl,
    headIconUrl,
    headAppleTouchIconUrl,
    headShortcutIconUrl,
    headIconSvgUrl,
    headIcon16Url,
    headIcon32Url,
    headIcon180Url,
    headIcon192Url,
    headIcon512Url,
    headMaskIconUrl,
    headMaskIconColor,
    headCanonicalUrl,
    headRobots,
    headGenerator,
    contentHash,
    fetchedAt,
    source: "cache",
    cacheKey: cacheConfig.key,
    cacheState: "hit-fresh",
  };
}

async function purgeCacheForScope(
  db: D1Database,
  cacheConfig: CmsCacheConfig,
  purgeScope: AppShellCachePurgeScope,
): Promise<number | undefined> {
  if (purgeScope === "cache-key-prefix" && cacheConfig.keyPrefix) {
    return purgeCacheEntriesByPrefix(db, cacheConfig.keyPrefix);
  }

  return purgeCacheTable(db);
}

export async function purgeAppShellCache(
  options: AppShellCachePurgeOptions = {},
): Promise<AppShellCachePurgeResult> {
  const queryConfig = readQueryConfig(options);
  const cacheConfig = readCacheConfig(queryConfig);
  const db = getCacheDatabase();

  if (!db) {
    logDebug("purge_skipped_missing_cache_binding", { cacheKey: cacheConfig.key });
    return {
      ok: false,
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
      fetchedAt: new Date().toISOString(),
      mode: "purge",
      error: "D1 CACHE binding is missing.",
      source: "cache",
    };
  }

  try {
    const purgedEntries = await purgeCacheForScope(
      db,
      cacheConfig,
      options.purgeScope ?? "all",
    );
    logDebug("purge_success", {
      cacheKey: cacheConfig.key,
      cacheKeyPrefix: cacheConfig.keyPrefix,
      purgeScope: options.purgeScope ?? "all",
      purgedEntries,
    });
    return {
      ok: true,
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
      fetchedAt: new Date().toISOString(),
      purgedEntries,
      mode: "purge",
      source: "cache",
    };
  } catch (error) {
    logError("purge_failed", error, { cacheKey: cacheConfig.key });
    return {
      ok: false,
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
      fetchedAt: new Date().toISOString(),
      mode: "purge",
      error: error instanceof Error ? error.message : "Unknown purge error.",
      source: "cache",
    };
  }
}

export async function refreshAppShellCache(
  options: AppShellCacheRefreshOptions = {},
): Promise<AppShellCacheRefreshResult> {
  const queryConfig = readQueryConfig(options);
  const cacheConfig = readCacheConfig(queryConfig);
  const db = getCacheDatabase();
  const purgeAll = options.purgeAll === true;
  const purgeBeforeRefresh = purgeAll ? "all" : options.purgeBeforeRefresh;
  const assetBaseUrl = (options.assetBaseUrl ?? "").trim();
  let purgedEntries: number | undefined;
  let assetsDiscovered: number | undefined;
  let assetsPrewarmed: number | undefined;
  let assetsFailed: number | undefined;
  const mode: AppShellCacheRefreshResult["mode"] = purgeAll
    ? "purge-and-refresh"
    : "refresh";

  if (!db) {
    logDebug("refresh_skipped_missing_cache_binding", { cacheKey: cacheConfig.key });
    return {
      ok: false,
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
      fetchedAt: new Date().toISOString(),
      mode,
      error: "D1 CACHE binding is missing.",
      source: "origin",
    };
  }

  try {
    if (purgeBeforeRefresh) {
      purgedEntries = await purgeCacheForScope(db, cacheConfig, purgeBeforeRefresh);
      logDebug("refresh_purge_before_seed", {
        cacheKey: cacheConfig.key,
        cacheKeyPrefix: cacheConfig.keyPrefix,
        purgeScope: purgeBeforeRefresh,
        purgedEntries,
      });
    }

    logDebug("refresh_start", { cacheKey: cacheConfig.key, mode });
    const originContent = await fetchOriginContent(queryConfig, cacheConfig);
    const cacheTimestamps = await writeCache(
      db,
      cacheConfig.key,
      originContent,
    );
    const prewarmResult = await prewarmAssetUrls(originContent, { assetBaseUrl });
    assetsDiscovered = prewarmResult.discovered;
    assetsPrewarmed = prewarmResult.prewarmed;
    assetsFailed = prewarmResult.failed;

    logDebug("refresh_success", {
      cacheKey: cacheConfig.key,
      fetchedAt: cacheTimestamps.fetchedAt,
      expiresAt: cacheTimestamps.expiresAt,
      assetsDiscovered,
      assetsPrewarmed,
      assetsFailed,
    });
    return {
      ok: true,
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
      contentHash: originContent.contentHash,
      assetsDiscovered,
      assetsPrewarmed,
      assetsFailed,
      fetchedAt: cacheTimestamps.fetchedAt,
      expiresAt: cacheTimestamps.expiresAt,
      purgedEntries,
      mode,
      source: "origin",
    };
  } catch (error) {
    logError("refresh_failed", error, { cacheKey: cacheConfig.key });
    return {
      ok: false,
      cacheKey: cacheConfig.key,
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
      fetchedAt: new Date().toISOString(),
      purgedEntries,
      mode,
      error: error instanceof Error ? error.message : "Unknown refresh error.",
      source: "origin",
    };
  }
}

function cacheMissResponse(
  queryConfig: CmsQueryConfig,
  cacheConfig: CmsCacheConfig,
  reason: string,
): AppShellContent {
  return {
    collection: queryConfig.collection,
    siteKey: queryConfig.siteKey,
    slug: queryConfig.slug,
    languageCode: queryConfig.languageCode,
    resolvedLanguageCode: DEFAULT_LANGUAGE_CODE,
    languageFallbackUsed: queryConfig.languageCode.toLowerCase() !== DEFAULT_LANGUAGE_CODE,
    releaseChannel: queryConfig.releaseChannel,
    hero: null,
    sections: [],
    renderedHtml: "",
    layoutChrome: "carded",
    fetchedAt: new Date().toISOString(),
    error: reason,
    source: "cache",
    cacheKey: cacheConfig.key,
    cacheState: "miss",
  };
}

function shouldRefreshCachedLanguageFallback(
  cachedContent: AppShellContent,
  queryConfig: CmsQueryConfig,
  cached: CacheRow,
): boolean {
  if (cachedContent.languageFallbackUsed !== true) {
    return false;
  }

  const requestedLanguage = normalizeCmsLanguageCode(queryConfig.languageCode).toLowerCase();
  const defaultLanguage = DEFAULT_LANGUAGE_CODE.toLowerCase();
  if (requestedLanguage === defaultLanguage) {
    return false;
  }

  const resolvedLanguage = normalizeCmsLanguageCode(
    cachedContent.resolvedLanguageCode ?? defaultLanguage,
  ).toLowerCase();
  if (resolvedLanguage === requestedLanguage) {
    return false;
  }

  const refreshSeconds = readLanguageFallbackRefreshSeconds();
  if (refreshSeconds === 0) {
    return true;
  }

  const now = Math.floor(Date.now() / 1000);
  const ageSeconds = Math.max(0, now - cached.fetched_at);
  return ageSeconds >= refreshSeconds;
}

function shouldRefreshCachedPayloadVersion(cachedContent: AppShellContent): boolean {
  return (cachedContent.cachePayloadVersion ?? 0) < APP_SHELL_CACHE_PAYLOAD_VERSION;
}

async function refreshCachedPayloadVersion(options: {
  db: D1Database;
  queryConfig: CmsQueryConfig;
  cacheConfig: CmsCacheConfig;
  cachedContent: AppShellContent;
  cached: CacheRow;
}): Promise<AppShellContent> {
  const { db, queryConfig, cacheConfig, cachedContent, cached } = options;
  const staleExpiresAt = new Date(cached.expires_at * 1000).toISOString();

  logDebug("cache_hit_payload_version_stale", {
    cacheKey: cacheConfig.key,
    slug: queryConfig.slug,
    languageCode: queryConfig.languageCode,
    cachePayloadVersion: cachedContent.cachePayloadVersion ?? 0,
    expectedCachePayloadVersion: APP_SHELL_CACHE_PAYLOAD_VERSION,
    fetchedAt: new Date(cached.fetched_at * 1000).toISOString(),
  });

  try {
    const purgedEntries = await purgeCacheEntry(db, cacheConfig.key);
    logDebug("cache_hit_payload_version_purged", {
      cacheKey: cacheConfig.key,
      purgedEntries,
    });

    const refreshed = await refreshAppShellCache({
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
    });
    if (refreshed.ok) {
      const latest = await readCache(db, cacheConfig.key);
      if (latest) {
        const latestContent = sanitizeCachedContent(
          JSON.parse(latest.payload),
          queryConfig,
          cacheConfig,
        );
        return {
          ...latestContent,
          cacheState: "hit-fresh",
          expiresAt: new Date(latest.expires_at * 1000).toISOString(),
        };
      }
    }

    logDebug("cache_hit_payload_version_refresh_failed", {
      cacheKey: cacheConfig.key,
      error: refreshed.error ?? "Refresh completed without writing a cache row.",
    });
  } catch (error) {
    logError("cache_hit_payload_version_refresh_failed", error, {
      cacheKey: cacheConfig.key,
    });
  }

  return {
    ...cachedContent,
    cacheState: "hit-stale",
    expiresAt: staleExpiresAt,
  };
}

async function refreshCachedLanguageFallback(options: {
  db: D1Database;
  queryConfig: CmsQueryConfig;
  cacheConfig: CmsCacheConfig;
  cachedContent: AppShellContent;
  cached: CacheRow;
}): Promise<AppShellContent> {
  const { db, queryConfig, cacheConfig, cachedContent, cached } = options;
  const staleExpiresAt = new Date(cached.expires_at * 1000).toISOString();

  logDebug("cache_hit_language_fallback_stale", {
    cacheKey: cacheConfig.key,
    slug: queryConfig.slug,
    languageCode: queryConfig.languageCode,
    resolvedLanguageCode: cachedContent.resolvedLanguageCode ?? null,
    fetchedAt: new Date(cached.fetched_at * 1000).toISOString(),
  });

  try {
    const purgedEntries = await purgeCacheEntry(db, cacheConfig.key);
    logDebug("cache_hit_language_fallback_purged", {
      cacheKey: cacheConfig.key,
      purgedEntries,
    });

    const refreshed = await refreshAppShellCache({
      slug: queryConfig.slug,
      languageCode: queryConfig.languageCode,
    });
    if (refreshed.ok) {
      const latest = await readCache(db, cacheConfig.key);
      if (latest) {
        const latestContent = sanitizeCachedContent(
          JSON.parse(latest.payload),
          queryConfig,
          cacheConfig,
        );
        return {
          ...latestContent,
          cacheState: "hit-fresh",
          expiresAt: new Date(latest.expires_at * 1000).toISOString(),
        };
      }
    }

    logDebug("cache_hit_language_fallback_refresh_failed", {
      cacheKey: cacheConfig.key,
      error: refreshed.error ?? "Refresh completed without writing a cache row.",
    });
  } catch (error) {
    logError("cache_hit_language_fallback_refresh_failed", error, {
      cacheKey: cacheConfig.key,
    });
  }

  return {
    ...cachedContent,
    cacheState: "hit-stale",
    expiresAt: staleExpiresAt,
  };
}

export async function fetchAppShellContent(
  options: AppShellContentOptions = {},
): Promise<AppShellContent> {
  const queryConfig = readQueryConfig(options);
  const cacheConfig = readCacheConfig(queryConfig);
  const db = getCacheDatabase();
  logDebug("content_fetch_start", {
    cacheKey: cacheConfig.key,
    allowRuntimeRefresh: cacheConfig.allowRuntimeRefresh,
    seedOnMiss: cacheConfig.seedOnMiss,
    hasCacheBinding: Boolean(db),
  });

  if (!db) {
    if (!cacheConfig.allowRuntimeRefresh) {
      return cacheMissResponse(
        queryConfig,
        cacheConfig,
        "Cache binding is not configured and runtime refresh is disabled.",
      );
    }

    try {
      return await fetchOriginContent(queryConfig, cacheConfig);
    } catch (error) {
      logError("content_fetch_origin_fallback_failed", error, {
        cacheKey: cacheConfig.key,
      });
      return cacheMissResponse(
        queryConfig,
        cacheConfig,
        error instanceof Error ? error.message : "Unable to load content from origin.",
      );
    }
  }

  const cached = await readCache(db, cacheConfig.key);
  logDebug("cache_lookup_result", {
    cacheKey: cacheConfig.key,
    hit: Boolean(cached),
  });

  if (cached) {
    try {
      const cachedContent = sanitizeCachedContent(
        JSON.parse(cached.payload),
        queryConfig,
        cacheConfig,
      );
      if (shouldRefreshCachedPayloadVersion(cachedContent)) {
        return refreshCachedPayloadVersion({
          db,
          queryConfig,
          cacheConfig,
          cachedContent,
          cached,
        });
      }

      if (
        (cacheConfig.allowRuntimeRefresh || cacheConfig.seedOnMiss) &&
        shouldRefreshCachedLanguageFallback(cachedContent, queryConfig, cached)
      ) {
        return refreshCachedLanguageFallback({
          db,
          queryConfig,
          cacheConfig,
          cachedContent,
          cached,
        });
      }

      logDebug("cache_hit_persistent", { cacheKey: cacheConfig.key });
      return {
        ...cachedContent,
        cacheState: "hit-fresh",
        expiresAt: new Date(cached.expires_at * 1000).toISOString(),
      };
    } catch (error) {
      logError("cache_hit_parse_failed", error, { cacheKey: cacheConfig.key });
      if (!cacheConfig.allowRuntimeRefresh && !cacheConfig.seedOnMiss) {
        return cacheMissResponse(
          queryConfig,
          cacheConfig,
          "Cached content could not be parsed. Trigger /api/cache/refresh to replace the cache row.",
        );
      }

      try {
        logDebug("cache_hit_parse_failed_refresh_attempt", { cacheKey: cacheConfig.key });
        const refreshed = await refreshAppShellCache({
          slug: queryConfig.slug,
          languageCode: queryConfig.languageCode,
        });
        if (refreshed.ok) {
          const latest = await readCache(db, cacheConfig.key);
          if (latest) {
            const latestContent = sanitizeCachedContent(
              JSON.parse(latest.payload),
              queryConfig,
              cacheConfig,
            );
            return {
              ...latestContent,
              cacheState: "hit-fresh",
              expiresAt: new Date(latest.expires_at * 1000).toISOString(),
            };
          }
        }
      } catch (refreshError) {
        logError("cache_hit_parse_failed_refresh_failed", refreshError, {
          cacheKey: cacheConfig.key,
        });
      }
      return cacheMissResponse(
        queryConfig,
        cacheConfig,
        error instanceof Error ? error.message : "Failed to parse cached payload.",
      );
    }
  }

  if (!cacheConfig.allowRuntimeRefresh && !cacheConfig.seedOnMiss) {
    logDebug("cache_miss_runtime_refresh_disabled", { cacheKey: cacheConfig.key });
    return cacheMissResponse(
      queryConfig,
      cacheConfig,
      "Content cache is empty. Trigger /api/cache/refresh before serving users or set DIRECTUS_CACHE_SEED_ON_MISS=true for bootstrap recovery.",
    );
  }

  const refreshed = await refreshAppShellCache({
    slug: queryConfig.slug,
    languageCode: queryConfig.languageCode,
  });
  if (!refreshed.ok) {
    logDebug("cache_miss_refresh_failed", {
      cacheKey: cacheConfig.key,
      error: refreshed.error ?? "Unknown refresh error",
    });
    return cacheMissResponse(
      queryConfig,
      cacheConfig,
      refreshed.error ?? "Unable to refresh content from origin.",
    );
  }

  const seeded = await readCache(db, cacheConfig.key);
  if (!seeded) {
    logDebug("cache_miss_refresh_succeeded_but_no_row", { cacheKey: cacheConfig.key });
    return cacheMissResponse(
      queryConfig,
      cacheConfig,
      "Cache refresh completed but no cached record was found.",
    );
  }

  try {
    const content = sanitizeCachedContent(JSON.parse(seeded.payload), queryConfig, cacheConfig);
    logDebug("cache_miss_refresh_seeded", {
      cacheKey: cacheConfig.key,
      expiresAt: new Date(seeded.expires_at * 1000).toISOString(),
    });
    return {
      ...content,
      cacheState: "hit-fresh",
      expiresAt: new Date(seeded.expires_at * 1000).toISOString(),
    };
  } catch (error) {
    logError("cache_miss_refresh_seeded_parse_failed", error, {
      cacheKey: cacheConfig.key,
    });
    return cacheMissResponse(
      queryConfig,
      cacheConfig,
      error instanceof Error ? error.message : "Failed to parse refreshed cached payload.",
    );
  }
}

export async function fetchAppShellCacheVersion(
  options: AppShellContentOptions = {},
): Promise<AppShellCacheVersion> {
  const content = await fetchAppShellContent(options);
  return {
    cacheKey: content.cacheKey,
    slug: content.slug,
    languageCode: content.languageCode,
    contentHash: content.contentHash ?? null,
    fetchedAt: content.fetchedAt,
    cacheState: content.cacheState,
  };
}
