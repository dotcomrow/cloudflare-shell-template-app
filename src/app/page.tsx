import {
  fetchAppShellContent,
  fetchAppShellOriginContent,
  type AppShellContent,
} from "@lib/cms/directus";
import packageJson from "../../package.json";
import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { cache } from "react";
import { headers } from "next/headers";
import { resolveAuthRuntimeConfig } from "@lib/auth/runtimeConfig";
import AuthRuntimeInitializer from "./AuthRuntimeInitializer";
import AuthSessionExpiryPopup from "./AuthSessionExpiryPopup";
import CmsModuleHydrator from "./CmsModuleHydrator";
import FloatingWidgetDock from "./FloatingWidgetDock";
import PageAccessGate from "./PageAccessGate";
import ShellAuthProfileButton from "./ShellAuthProfileButton";
import ThemeModeSelector from "./ThemeModeSelector";

export const dynamic = "force-dynamic";

const DEFAULT_GRAPHQL_HTTP_URLS = {
  dev: "https://cf-suncoast-graphql-proxy.dev.suncoast.systems/graphql",
  prod: "https://cf-suncoast-graphql-proxy.prod.suncoast.systems/graphql",
} as const;

const GRAPHQL_AUTH_TOKEN_STORAGE_KEYS = [
  "suncoast.auth.access_token",
  "suncoast.auth.token",
  "suncoast.auth.bearer_token",
  "mfe.preview.authToken",
  "access_token",
] as const;
const AUTH_RUNTIME_ACCESS_TOKEN_STORAGE_KEY = "suncoast.auth.access_token";
const AUTH_RUNTIME_ID_TOKEN_STORAGE_KEY = "suncoast.auth.id_token";

function hasRenderableContent(content: AppShellContent): boolean {
  return content.renderedHtml.trim().length > 0;
}

function allowRuntimeOriginFallback(): boolean {
  const value = process.env.DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH;
  if (!value) {
    return false;
  }

  const normalized = value.trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(normalized);
}

function normalizeRuntimeEnvironment(value: string | undefined): "dev" | "prod" {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "prod" || normalized === "production") {
    return "prod";
  }
  return "dev";
}

function resolveSiteTag(value: string | undefined): "internal" | "external" | "" {
  const normalized = (value ?? "").trim().toLowerCase();
  if (!normalized) {
    return "";
  }
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.includes("internal")) {
    return "internal";
  }
  if (tokens.includes("external")) {
    return "external";
  }
  return "";
}

function toWebSocketUrl(httpUrl: string): string {
  const normalized = httpUrl.trim();
  if (!normalized) {
    return "";
  }

  try {
    const parsed = new URL(normalized);
    parsed.protocol = parsed.protocol === "http:" ? "ws:" : "wss:";
    return parsed.toString();
  } catch {
    if (normalized.startsWith("https://")) {
      return `wss://${normalized.slice("https://".length)}`;
    }
    if (normalized.startsWith("http://")) {
      return `ws://${normalized.slice("http://".length)}`;
    }
    return normalized;
  }
}

function resolveRuntimeGraphqlHttpUrl(): string {
  const explicit = asNonEmptyString(process.env.APP_GRAPHQL_HTTP_URL);
  if (explicit) {
    return explicit;
  }

  const runtimeEnvironment = normalizeRuntimeEnvironment(process.env.ENVIRONMENT);
  return runtimeEnvironment === "dev"
    ? DEFAULT_GRAPHQL_HTTP_URLS.dev
    : DEFAULT_GRAPHQL_HTTP_URLS.prod;
}

function resolveRuntimeGraphqlWsUrl(httpUrl: string): string {
  const explicit = asNonEmptyString(process.env.APP_GRAPHQL_WS_URL);
  if (explicit) {
    return explicit;
  }
  return toWebSocketUrl(httpUrl);
}

function buildModuleRuntimeBootstrapScript(): string {
  const tokenKeysJson = JSON.stringify(GRAPHQL_AUTH_TOKEN_STORAGE_KEYS);
  return `(function () {
  function ensureMfeBuildInfoRegistry() {
    if (!window.__SUNCOAST_MFE_BUILD_INFO__ || typeof window.__SUNCOAST_MFE_BUILD_INFO__ !== "object") {
      window.__SUNCOAST_MFE_BUILD_INFO__ = {};
    }
    return window.__SUNCOAST_MFE_BUILD_INFO__;
  }

  function mergeBuildInfoFromMfeRegistry() {
    var registry = window.SuncoastMfeRegistry;
    if (!registry || typeof registry !== "object") return;
    var target = ensureMfeBuildInfoRegistry();
    var keys = Object.keys(registry);
    for (var index = 0; index < keys.length; index += 1) {
      var key = keys[index];
      var entry = registry[key];
      if (!entry || typeof entry !== "object") continue;
      var buildInfo = entry.buildInfo;
      if (!buildInfo || typeof buildInfo !== "object") continue;
      target[key] = buildInfo;
    }
  }

  if (typeof window.__SUNCOAST_GET_MFE_BUILD_INFO__ !== "function") {
    window.__SUNCOAST_GET_MFE_BUILD_INFO__ = function (moduleKey) {
      mergeBuildInfoFromMfeRegistry();
      var registry = ensureMfeBuildInfoRegistry();
      if (typeof moduleKey === "string" && moduleKey.trim()) {
        var normalizedKey = moduleKey.trim();
        if (registry[normalizedKey]) {
          return registry[normalizedKey];
        }
        var keys = Object.keys(registry);
        for (var i = 0; i < keys.length; i += 1) {
          var key = keys[i];
          if (key.toLowerCase() === normalizedKey.toLowerCase()) {
            return registry[key];
          }
        }
        return null;
      }
      return Object.assign({}, registry);
    };
  }

  var root = document.getElementById("cms-root");
  if (!root || !root.dataset) return;

  var tokenStorageKeys = ${tokenKeysJson};

  function normalize(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function readFromStorage(storage) {
    if (!storage) return "";
    for (var i = 0; i < tokenStorageKeys.length; i += 1) {
      var key = tokenStorageKeys[i];
      try {
        var value = normalize(storage.getItem(key));
        if (value) return value;
      } catch (_error) {}
    }
    return "";
  }

  function readToken() {
    var globalAuth = window.__SUNCOAST_AUTH__;
    if (globalAuth && typeof globalAuth.getAccessToken === "function") {
      try {
        var dynamicToken = normalize(globalAuth.getAccessToken());
        if (dynamicToken) return dynamicToken;
      } catch (_error) {}
    }
    if (globalAuth) {
      var staticToken = normalize(globalAuth.accessToken);
      if (staticToken) return staticToken;
    }
    var sessionToken = "";
    var localToken = "";
    try {
      sessionToken = readFromStorage(window.sessionStorage);
    } catch (_error) {}
    if (sessionToken) {
      return sessionToken;
    }
    try {
      localToken = readFromStorage(window.localStorage);
    } catch (_error) {}
    return localToken;
  }

  function ensureRuntimeObject() {
    if (!window.__SUNCOAST_RUNTIME__ || typeof window.__SUNCOAST_RUNTIME__ !== "object") {
      window.__SUNCOAST_RUNTIME__ = {};
    }
    return window.__SUNCOAST_RUNTIME__;
  }

  function applyToken(token) {
    var normalizedToken = normalize(token);
    if (normalizedToken) {
      root.dataset.graphqlAuthToken = normalizedToken;
    } else {
      delete root.dataset.graphqlAuthToken;
    }

    var runtime = ensureRuntimeObject();
    var graphql = runtime.graphql && typeof runtime.graphql === "object" ? runtime.graphql : {};
    graphql.httpUrl = normalize(root.dataset.graphqlHttpUrl);
    graphql.wsUrl = normalize(root.dataset.graphqlWsUrl);
    graphql.authToken = normalizedToken;
    runtime.graphql = graphql;

    var auth = runtime.auth && typeof runtime.auth === "object" ? runtime.auth : {};
    auth.accessToken = normalizedToken;
    auth.isLoggedIn = !!normalizedToken;
    runtime.auth = auth;
  }

  function refreshToken() {
    applyToken(readToken());
  }

  refreshToken();
  window.addEventListener("focus", refreshToken);
  window.addEventListener("storage", function (event) {
    if (!event || !event.key) return;
    if (tokenStorageKeys.indexOf(event.key) >= 0) {
      refreshToken();
    }
  });
  window.addEventListener("suncoast-auth-token", function (event) {
    var token =
      event &&
      event.detail &&
      typeof event.detail.token === "string" ? event.detail.token : "";
    applyToken(token);
  });
  window.addEventListener("suncoast-auth-state", function (event) {
    var detail = event && event.detail && typeof event.detail === "object" ? event.detail : null;
    if (!detail) return;
    var token = normalize(typeof detail.accessToken === "string" ? detail.accessToken : "");
    applyToken(token);
    var runtime = ensureRuntimeObject();
    var auth = runtime.auth && typeof runtime.auth === "object" ? runtime.auth : {};
    auth.isLoggedIn = !!detail.isLoggedIn;
    auth.status = normalize(typeof detail.status === "string" ? detail.status : "");
    auth.accessToken = token;
    auth.idToken = normalize(typeof detail.idToken === "string" ? detail.idToken : "");
    auth.refreshToken = normalize(typeof detail.refreshToken === "string" ? detail.refreshToken : "");
    auth.expiresAt = typeof detail.expiresAt === "number" ? detail.expiresAt : null;
    auth.profile = detail.profile && typeof detail.profile === "object" ? detail.profile : null;
    auth.user = auth.profile;
    runtime.auth = auth;
  });
  window.__SUNCOAST_SET_AUTH_TOKEN__ = function (token) {
    var normalizedToken = typeof token === "string" ? token : "";
    applyToken(normalizedToken);
    var globalAuth = window.__SUNCOAST_AUTH__;
    if (globalAuth && typeof globalAuth.setTokens === "function") {
      try {
        globalAuth.setTokens({ access_token: normalizedToken });
      } catch (_error) {}
    }
  };
})();`;
}

function buildForceLoginBootstrapScript(options: {
  gatewayUrl?: string;
  gatewayAppSlug?: string;
  gatewayStartPath?: string;
  requiredRole?: string;
}): string {
  const gatewayUrlJson = JSON.stringify((options.gatewayUrl ?? "").trim());
  const gatewayAppSlugJson = JSON.stringify((options.gatewayAppSlug ?? "").trim());
  const gatewayStartPathJson = JSON.stringify((options.gatewayStartPath ?? "/start").trim() || "/start");
  const requiredRoleRaw = (options.requiredRole ?? "").trim();
  const normalizedRequiredRole =
    requiredRoleRaw && requiredRoleRaw.toLowerCase() !== "none"
      ? requiredRoleRaw.toLowerCase()
      : "";
  const requiredRoleJson = JSON.stringify(normalizedRequiredRole);
  const accessStorageKeyJson = JSON.stringify(AUTH_RUNTIME_ACCESS_TOKEN_STORAGE_KEY);
  const idStorageKeyJson = JSON.stringify(AUTH_RUNTIME_ID_TOKEN_STORAGE_KEY);
  const recentAttemptWindowMs = 60000;
  const recentAttemptWindowMsJson = JSON.stringify(recentAttemptWindowMs);

  return `(function () {
  var pendingClass = "shell-force-login-pending";
  document.documentElement.classList.add(pendingClass);

  function normalize(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function readLocalStorageValue(key) {
    try {
      return normalize(window.localStorage.getItem(key));
    } catch (_error) {
      return "";
    }
  }

  function fromBase64Url(value) {
    var normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
    var padding = (4 - (normalized.length % 4)) % 4;
    return atob(normalized + "=".repeat(padding));
  }

  function decodeJwtPayload(token) {
    var source = normalize(token);
    if (!source) return {};
    try {
      var parts = source.split(".");
      if (parts.length !== 3 || !parts[1]) return {};
      var decoded = fromBase64Url(parts[1]);
      var parsed = JSON.parse(decoded);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return parsed;
    } catch (_error) {
      return {};
    }
  }

  function collectRoleStrings(value, sink) {
    if (!Array.isArray(value)) return;
    for (var index = 0; index < value.length; index += 1) {
      var entry = normalize(value[index]);
      if (entry) sink.add(entry.toLowerCase());
    }
  }

  function collectRolesFromPayload(payload, sink) {
    collectRoleStrings(payload.roles, sink);

    var realmAccess = payload.realm_access;
    if (realmAccess && typeof realmAccess === "object" && !Array.isArray(realmAccess)) {
      collectRoleStrings(realmAccess.roles, sink);
    }

    var resourceAccess = payload.resource_access;
    if (resourceAccess && typeof resourceAccess === "object" && !Array.isArray(resourceAccess)) {
      var resourceKeys = Object.keys(resourceAccess);
      for (var i = 0; i < resourceKeys.length; i += 1) {
        var resource = resourceAccess[resourceKeys[i]];
        if (!resource || typeof resource !== "object" || Array.isArray(resource)) continue;
        collectRoleStrings(resource.roles, sink);
      }
    }
  }

  function parseAccessTokenExpiryMs(accessToken) {
    var payload = decodeJwtPayload(accessToken);
    var rawExp = payload.exp;
    if (typeof rawExp !== "number" || !isFinite(rawExp) || rawExp <= 0) {
      return null;
    }
    return Math.floor(rawExp * 1000);
  }

  function hasRequiredRole(requiredRole, accessToken, idToken) {
    var normalizedRequiredRole = normalize(requiredRole).toLowerCase();
    if (!normalizedRequiredRole) return true;

    var roles = new Set();
    collectRolesFromPayload(decodeJwtPayload(accessToken), roles);
    collectRolesFromPayload(decodeJwtPayload(idToken), roles);
    return roles.has(normalizedRequiredRole);
  }

  function shouldTreatTokenAsUsable(accessToken) {
    var token = normalize(accessToken);
    if (!token) {
      return false;
    }
    var expiresAt = parseAccessTokenExpiryMs(token);
    if (typeof expiresAt !== "number" || !isFinite(expiresAt)) {
      return true;
    }
    return Date.now() + 20000 < expiresAt;
  }

  function shouldSkipForRecentAttempt() {
    var markerKey = "suncoast.force_login.bootstrap_attempt";
    var raw = "";
    try {
      raw = window.sessionStorage.getItem(markerKey) || "";
    } catch (_error) {
      return false;
    }
    if (!raw) {
      return false;
    }
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") {
        return false;
      }
      if (normalize(parsed.url) !== window.location.href) {
        return false;
      }
      var timestamp = Number(parsed.ts);
      if (!isFinite(timestamp) || timestamp <= 0) {
        return false;
      }
      return Date.now() - timestamp < ${recentAttemptWindowMsJson};
    } catch (_error) {
      return false;
    }
  }

  function markAttempt(reason) {
    var markerKey = "suncoast.force_login.bootstrap_attempt";
    try {
      window.sessionStorage.setItem(
        markerKey,
        JSON.stringify({ url: window.location.href, ts: Date.now(), reason: normalize(reason) }),
      );
    } catch (_error) {
      // Ignore storage write errors.
    }
  }

  function redirectToGateway() {
    var gatewayUrl = ${gatewayUrlJson};
    var gatewayAppSlug = ${gatewayAppSlugJson};
    var gatewayStartPath = ${gatewayStartPathJson};
    if (!gatewayUrl) {
      return false;
    }
    var resolvedAppSlug = gatewayAppSlug;
    if (resolvedAppSlug === "shell") {
      var host = String(window.location.hostname || "").toLowerCase();
      if (host === "cloudflare-shell-template-app.suncoast.systems") {
        resolvedAppSlug = "shell-prod";
      }
    }
    if (!resolvedAppSlug) return false;
    try {
      var target = new URL(gatewayStartPath, gatewayUrl);
      target.searchParams.set("app", resolvedAppSlug);
      target.searchParams.set("return_to", window.location.href);
      window.location.assign(target.toString());
      return true;
    } catch (_error) {
      return false;
    }
  }

  var requiredRole = ${requiredRoleJson};
  var accessToken = readLocalStorageValue(${accessStorageKeyJson});
  var idToken = readLocalStorageValue(${idStorageKeyJson});
  var hasUsableAccessToken = shouldTreatTokenAsUsable(accessToken);
  var hasRole = hasRequiredRole(requiredRole, accessToken, idToken);
  var shouldForceLogin = !hasUsableAccessToken || !hasRole;

  if (!shouldForceLogin) {
    return;
  }

  if (shouldSkipForRecentAttempt()) {
    return;
  }

  if (redirectToGateway()) {
    markAttempt(hasUsableAccessToken ? "missing-role" : "missing-token");
    return;
  }
})();`;
}

function resolveThemeStyleMedia(mode: "auto" | "light" | "dark"): {
  light: string;
  dark: string;
} {
  if (mode === "light") {
    return { light: "all", dark: "not all" };
  }
  if (mode === "dark") {
    return { light: "not all", dark: "all" };
  }
  return { light: "all", dark: "(prefers-color-scheme: dark)" };
}

function buildGoogleAnalyticsBootstrapScript(measurementId: string): string {
  const measurementIdJson = JSON.stringify(measurementId);
  return `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', ${measurementIdJson});`;
}

function buildOpenObserveRumInitScript(config: Record<string, unknown>): string {
  const configJson = JSON.stringify(config ?? {});
  return `(function () {
  var rawConfig = ${configJson};
  var config = (rawConfig && typeof rawConfig === "object") ? rawConfig : {};
  var initPath = typeof config.__initPath === "string" && config.__initPath.trim().length > 0
    ? config.__initPath.trim()
    : "openobserveRum.init";
  var payload = Object.assign({}, config);
  delete payload.__initPath;

  function resolvePath(path) {
    var cursor = window;
    var segments = String(path || "").split(".");
    for (var i = 0; i < segments.length; i += 1) {
      var segment = segments[i];
      if (!segment) return undefined;
      cursor = cursor ? cursor[segment] : undefined;
    }
    return cursor;
  }

  function resolveInit() {
    var candidates = [
      initPath,
      "openobserveRum.init",
      "openobserve.init",
      "OpenObserve.init",
      "O2Rum.init"
    ];

    for (var i = 0; i < candidates.length; i += 1) {
      var fn = resolvePath(candidates[i]);
      if (typeof fn === "function") {
        return fn;
      }
    }
    return undefined;
  }

  function attemptInit() {
    var initFn = resolveInit();
    if (typeof initFn !== "function") {
      return false;
    }
    try {
      initFn(payload);
    } catch (_error) {
      return true;
    }
    return true;
  }

  if (attemptInit()) {
    return;
  }

  var attempts = 0;
  var maxAttempts = 60;
  var intervalId = setInterval(function () {
    attempts += 1;
    if (attemptInit() || attempts >= maxAttempts) {
      clearInterval(intervalId);
    }
  }, 250);
})();`;
}

function asNonEmptyString(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function resolveShellBuildStamp(): string {
  const version =
    asNonEmptyString(process.env.APP_BUILD_VERSION) ??
    asNonEmptyString(process.env.npm_package_version) ??
    asNonEmptyString(
      packageJson && typeof packageJson.version === "string"
        ? packageJson.version
        : undefined,
    ) ??
    "unknown";
  const commit =
    asNonEmptyString(process.env.APP_BUILD_COMMIT) ??
    asNonEmptyString(process.env.GITHUB_SHA) ??
    asNonEmptyString(process.env.VERCEL_GIT_COMMIT_SHA) ??
    asNonEmptyString(process.env.CF_PAGES_COMMIT_SHA) ??
    "";
  const buildTime =
    asNonEmptyString(process.env.APP_BUILD_TIMESTAMP) ??
    asNonEmptyString(process.env.BUILD_TIMESTAMP) ??
    "";
  const commitPart = commit ? `+${commit.slice(0, 7)}` : "";
  const timePart = buildTime ? `@${buildTime}` : "";
  return `${version}${commitPart}${timePart}`;
}

function inferIconMimeType(url: string): string | undefined {
  const normalized = url.trim().toLowerCase();
  if (normalized.endsWith(".svg") || normalized.includes(".svg?")) {
    return "image/svg+xml";
  }
  if (normalized.endsWith(".ico") || normalized.includes(".ico?")) {
    return "image/x-icon";
  }
  if (normalized.endsWith(".png") || normalized.includes(".png?")) {
    return "image/png";
  }
  return undefined;
}

function deriveSizedIconUrl(url: string | undefined, size: number): string | undefined {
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

function buildMetadataIcons(content: AppShellContent): Metadata["icons"] | undefined {
  type IconEntry = { url: string; sizes?: string; type?: string };
  const iconEntries: IconEntry[] = [];
  const pushIcon = (url: string | undefined, sizes?: string, type?: string) => {
    const normalizedUrl = asNonEmptyString(url);
    if (!normalizedUrl) return;
    const resolvedType = type ?? inferIconMimeType(normalizedUrl);
    const duplicate = iconEntries.some(
      (entry) =>
        entry.url === normalizedUrl &&
        (entry.sizes ?? "") === (sizes ?? "") &&
        (entry.type ?? "") === (resolvedType ?? ""),
    );
    if (duplicate) return;
    iconEntries.push({
      url: normalizedUrl,
      ...(sizes ? { sizes } : {}),
      ...(resolvedType ? { type: resolvedType } : {}),
    });
  };

  const baseIconUrl = asNonEmptyString(content.headIconUrl);
  const icon16 = asNonEmptyString(content.headIcon16Url) ?? deriveSizedIconUrl(baseIconUrl, 16);
  const icon32 = asNonEmptyString(content.headIcon32Url) ?? deriveSizedIconUrl(baseIconUrl, 32);
  const icon180 =
    asNonEmptyString(content.headIcon180Url) ??
    asNonEmptyString(content.headAppleTouchIconUrl) ??
    deriveSizedIconUrl(baseIconUrl, 180);
  const icon192 = asNonEmptyString(content.headIcon192Url) ?? deriveSizedIconUrl(baseIconUrl, 192);
  const icon512 = asNonEmptyString(content.headIcon512Url) ?? deriveSizedIconUrl(baseIconUrl, 512);
  const iconSvg = asNonEmptyString(content.headIconSvgUrl);
  const shortcut = asNonEmptyString(content.headShortcutIconUrl) ?? baseIconUrl;
  const maskIconUrl = asNonEmptyString(content.headMaskIconUrl);
  const maskIconColor = asNonEmptyString(content.headMaskIconColor);

  pushIcon(icon16, "16x16");
  pushIcon(icon32, "32x32");
  pushIcon(icon192, "192x192");
  pushIcon(icon512, "512x512");
  pushIcon(iconSvg, undefined, "image/svg+xml");
  pushIcon(baseIconUrl);

  const metadataIcons: NonNullable<Metadata["icons"]> = {};
  if (iconEntries.length > 0) {
    metadataIcons.icon = iconEntries;
  }

  if (shortcut) {
    metadataIcons.shortcut = [{ url: shortcut, ...(inferIconMimeType(shortcut) ? { type: inferIconMimeType(shortcut) } : {}) }];
  }

  if (icon180) {
    metadataIcons.apple = [{ url: icon180, sizes: "180x180", type: inferIconMimeType(icon180) }];
  }

  if (maskIconUrl) {
    metadataIcons.other = [
      {
        rel: "mask-icon",
        url: maskIconUrl,
        ...(maskIconColor ? { color: maskIconColor } : {}),
      },
    ];
  }

  if (Object.keys(metadataIcons).length > 0) {
    return metadataIcons;
  }
  return undefined;
}

const resolvePageContent = cache(async (): Promise<AppShellContent> => {
  const cachedContent = await fetchAppShellContent();
  const shouldUseOriginFallback =
    allowRuntimeOriginFallback() && !hasRenderableContent(cachedContent);
  if (shouldUseOriginFallback) {
    return fetchAppShellOriginContent();
  }
  return cachedContent;
});

export async function generateMetadata(): Promise<Metadata> {
  const content = await resolvePageContent();

  const metadata: Metadata = {};
  if (content.headTitle) {
    metadata.title = content.headTitle;
  }
  if (content.headDescription) {
    metadata.description = content.headDescription;
  }
  if (content.headGenerator) {
    metadata.generator = content.headGenerator;
  }

  if (content.headManifestUrl) {
    metadata.manifest = content.headManifestUrl;
  }

  const metadataIcons = buildMetadataIcons(content);
  if (metadataIcons) {
    metadata.icons = metadataIcons;
  }

  if (content.headCanonicalUrl) {
    metadata.alternates = { canonical: content.headCanonicalUrl };
  }
  if (content.headRobots) {
    metadata.robots = content.headRobots;
  }

  return metadata;
}

export async function generateViewport(): Promise<Viewport> {
  const content = await resolvePageContent();
  const viewport: Viewport = {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
  };
  if (content.headThemeColor) {
    viewport.themeColor = content.headThemeColor;
  }
  return viewport;
}

export default async function HomePage() {
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  const content = await resolvePageContent();

  if (content.renderedHtml.trim().length === 0) {
    throw new Error(content.error ?? "No CMS HTML content is configured for this page.");
  }
  const renderedHtml = content.renderedHtml;
  if (!content.themeMode || !content.themeSwitcherPosition || !content.themeSwitcherDockDirection) {
    throw new Error("Required theme/widget settings are missing from CMS page configuration.");
  }
  const defaultThemeMode = content.themeMode;
  const themeSwitcherPosition = content.themeSwitcherPosition;
  const themeSwitcherDockDirection = content.themeSwitcherDockDirection;
  const widgetDockEnabled = content.widgetDockEnabled === true;
  const themeStyleMedia = resolveThemeStyleMedia(defaultThemeMode);
  const hasThemeStyles = Boolean(content.themeCssLight || content.themeCssDark);
  const gaMeasurementId = content.analyticsGoogleMeasurementId ?? "";
  const gaBootstrapScript = gaMeasurementId
    ? buildGoogleAnalyticsBootstrapScript(gaMeasurementId)
    : "";
  const openObserveRumScriptUrl = content.analyticsOpenObserveRumScriptUrl ?? "";
  const openObserveRumConfig = content.analyticsOpenObserveRumConfig;
  const openObserveRumInitScript =
    openObserveRumScriptUrl && openObserveRumConfig
      ? buildOpenObserveRumInitScript(openObserveRumConfig)
      : "";
  const runtimeGraphqlHttpUrl = resolveRuntimeGraphqlHttpUrl();
  const runtimeGraphqlWsUrl = resolveRuntimeGraphqlWsUrl(runtimeGraphqlHttpUrl);
  const moduleRuntimeBootstrapScript = buildModuleRuntimeBootstrapScript();
  const authConfig = resolveAuthRuntimeConfig();
  const siteTag = resolveSiteTag(process.env.DIRECTUS_CONTENT_SITE_KEY);
  const shellBuildStamp = resolveShellBuildStamp();
  const forceLoginForPageAccess = content.forceLoginForPageAccess === true;
  const requiredRoleForPageAccess = forceLoginForPageAccess
    ? (content.requiredRoleForPageAccess ?? "")
    : "";
  const forceLoginBootstrapScript = forceLoginForPageAccess
    ? buildForceLoginBootstrapScript({
        gatewayUrl: authConfig.gatewayUrl,
        gatewayAppSlug: authConfig.gatewayAppSlug,
        gatewayStartPath: authConfig.gatewayStartPath,
        requiredRole: requiredRoleForPageAccess,
      })
    : "";

  return (
    <>
      {forceLoginBootstrapScript ? (
        <Script
          id="cms-force-login-bootstrap"
          strategy="beforeInteractive"
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: forceLoginBootstrapScript,
          }}
        />
      ) : null}
      {content.renderedCss ? (
        <style
          id="cms-layout-css"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: content.renderedCss }}
        />
      ) : null}
      {content.themeCssLight ? (
        <style
          id="cms-theme-css-light"
          media={themeStyleMedia.light}
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: content.themeCssLight }}
        />
      ) : null}
      {content.themeCssDark ? (
        <style
          id="cms-theme-css-dark"
          media={themeStyleMedia.dark}
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: content.themeCssDark }}
        />
      ) : null}
      <div
        id="cms-root"
        data-source={content.source}
        data-cache-state={content.cacheState}
        data-cache-key={content.cacheKey}
        data-release-channel={content.releaseChannel}
        data-content-hash={content.contentHash}
        data-graphql-http-url={runtimeGraphqlHttpUrl}
        data-graphql-ws-url={runtimeGraphqlWsUrl}
        data-theme-mode-default={defaultThemeMode}
        data-site-tag={siteTag || undefined}
        data-theme-switcher-position={themeSwitcherPosition}
        data-theme-switcher-dock-direction={themeSwitcherDockDirection}
        data-auth-enabled={authConfig.enabled ? "true" : "false"}
        data-auth-client-id={authConfig.clientId || undefined}
        data-auth-scope={authConfig.scope || undefined}
        data-auth-audience={authConfig.audience}
        data-auth-gateway-url={authConfig.gatewayUrl}
        data-auth-gateway-app-slug={authConfig.gatewayAppSlug}
        data-auth-gateway-code-param={authConfig.gatewayCodeParam}
        data-auth-gateway-start-path={authConfig.gatewayStartPath}
        data-auth-gateway-exchange-path={authConfig.gatewayExchangePath}
        data-auth-authorization-url={authConfig.authorizationUrl}
        data-auth-token-url={authConfig.tokenUrl}
        data-auth-user-info-url={authConfig.userInfoUrl}
        data-auth-logout-url={authConfig.logoutUrl}
        data-auth-profile-referrer={authConfig.profileReferrer}
        data-auth-profile-referrer-uri-external={authConfig.profileReferrerUriExternal}
        data-auth-profile-referrer-uri-internal={authConfig.profileReferrerUriInternal}
        data-auth-redirect-uri={authConfig.redirectUri}
        data-auth-post-logout-redirect-uri={authConfig.postLogoutRedirectUri}
        data-force-login-for-page-access={forceLoginForPageAccess ? "true" : "false"}
        data-required-role-for-page-access={requiredRoleForPageAccess || undefined}
        dangerouslySetInnerHTML={{ __html: renderedHtml }}
      />
      <AuthRuntimeInitializer config={authConfig} />
      <PageAccessGate
        config={authConfig}
        forceLoginForPageAccess={forceLoginForPageAccess}
        requiredRoleForPageAccess={requiredRoleForPageAccess}
      />
      {authConfig.enabled ? <AuthSessionExpiryPopup config={authConfig} /> : null}
      {widgetDockEnabled ? (
        <FloatingWidgetDock
          position={themeSwitcherPosition}
          direction={themeSwitcherDockDirection}
          accessory={
            <ShellAuthProfileButton
              config={authConfig}
              position={themeSwitcherPosition}
              siteTag={siteTag}
              buildStamp={shellBuildStamp}
            />
          }
        >
          <ThemeModeSelector defaultMode={defaultThemeMode} enabled={hasThemeStyles} />
        </FloatingWidgetDock>
      ) : null}
      <Script
        id="cms-module-runtime-bootstrap"
        strategy="afterInteractive"
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: moduleRuntimeBootstrapScript }}
      />
      <CmsModuleHydrator />
      {gaMeasurementId ? (
        <>
          <Script
            id="cms-ga-src"
            strategy="afterInteractive"
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaMeasurementId)}`}
            nonce={nonce}
          />
          {gaBootstrapScript ? (
            <Script
              id="cms-ga-bootstrap"
              strategy="afterInteractive"
              nonce={nonce}
              dangerouslySetInnerHTML={{ __html: gaBootstrapScript }}
            />
          ) : null}
        </>
      ) : null}
      {openObserveRumScriptUrl ? (
        <Script
          id="cms-openobserve-rum-src"
          strategy="afterInteractive"
          src={openObserveRumScriptUrl}
          nonce={nonce}
        />
      ) : null}
      {openObserveRumInitScript ? (
        <Script
          id="cms-openobserve-rum-init"
          strategy="afterInteractive"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: openObserveRumInitScript }}
        />
      ) : null}
    </>
  );
}
