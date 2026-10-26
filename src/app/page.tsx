import {
  buildCmsContentRouteCandidates,
  fetchAppShellContent,
  fetchAppShellOriginContent,
  matchCmsContentRoutePattern,
  normalizeCmsContentSlug,
  resolveCmsLanguageFromAcceptLanguage,
  renderRequestContextTemplates,
  type AppShellContent,
} from "@lib/cms/directus";
import packageJson from "../../package.json";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import Script from "next/script";
import { cache } from "react";
import { headers } from "next/headers";
import { cookies } from "next/headers";
import { Buffer } from "node:buffer";
import { resolveAuthRuntimeConfig } from "@lib/auth/runtimeConfig";
import {
  cmsIconRouteUrl,
  deriveSizedCmsIconUrl,
  isDataImageUrl,
  normalizeDataImageUrl,
  type CmsIconKind,
} from "@lib/cms/icon-response";
import AuthRuntimeInitializer from "./AuthRuntimeInitializer";
import AuthSessionExpiryPopup from "./AuthSessionExpiryPopup";
import CmsModuleHydrator from "./CmsModuleHydrator";
import FloatingWidgetDock from "./FloatingWidgetDock";
import OpenObserveTelemetry from "./OpenObserveTelemetry";
import PageAccessGate from "./PageAccessGate";
import ShellBrowserNotifications from "./ShellBrowserNotifications";
import ShellAuthProfileButton from "./ShellAuthProfileButton";
import ThemeModeSelector from "./ThemeModeSelector";
import { renderServerRenderedSections } from "@lib/cms/server-rendered-section";
import { SSR_ACCESS_TOKEN_COOKIE_NAME } from "@lib/auth/ssr-token-cookie";
import { buildAppleSplashBootstrapScript } from "@lib/cms/splash-screen";

export const dynamic = "force-dynamic";

type PageRouteParams = {
  slug?: string[] | string;
};

type PageProps = {
  params?: Promise<PageRouteParams>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const GRAPHQL_AUTH_TOKEN_STORAGE_KEYS = [
  "suncoast.auth.access_token",
  "suncoast.auth.token",
  "suncoast.auth.bearer_token",
  "mfe.preview.authToken",
  "access_token",
] as const;
const AUTH_RUNTIME_ACCESS_TOKEN_STORAGE_KEY = "suncoast.auth.access_token";
const ORIGINAL_REQUEST_URL_HEADER = "x-suncoast-original-request-url";

function hasRenderableContent(content: AppShellContent): boolean {
  return content.renderedHtml.trim().length > 0;
}

function resolveBearerAuthorization(value: string | null): string | undefined {
  const normalized = value?.trim();
  return normalized && /^Bearer\s+\S+$/i.test(normalized) ? normalized : undefined;
}

function resolveCookieBearerAuthorization(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  try {
    const token = Buffer.from(value, "base64url").toString("utf8").trim();
    return token ? `Bearer ${token}` : undefined;
  } catch {
    return undefined;
  }
}

function queryRecordFromSearchParams(
  searchParams: URLSearchParams,
): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {};
  searchParams.forEach((value, key) => {
    const existing = query[key];
    if (existing === undefined) {
      query[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      query[key] = [existing, value];
    }
  });
  return query;
}

async function resolvePageQuery(
  props: PageProps,
  requestHeaders: Headers,
): Promise<Record<string, string | string[]>> {
  const originalRequestUrl = requestHeaders.get(ORIGINAL_REQUEST_URL_HEADER)?.trim();
  if (originalRequestUrl) {
    try {
      return queryRecordFromSearchParams(new URL(originalRequestUrl).searchParams);
    } catch {
      // Fall through to Next's searchParams representation.
    }
  }
  const searchParams = await props.searchParams;
  if (!searchParams) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(searchParams).filter(
      (entry): entry is [string, string | string[]] => entry[1] !== undefined,
    ),
  );
}

function resolveOriginalRequestUrl(requestHeaders: Headers): string | undefined {
  const value = requestHeaders.get(ORIGINAL_REQUEST_URL_HEADER)?.trim();
  if (!value) {
    return undefined;
  }
  try {
    return new URL(value).toString();
  } catch {
    return undefined;
  }
}

function resolvePageUrl(
  requestHeaders: Headers,
  path: string,
  query: Record<string, string | string[]>,
): string {
  const forwardedHost = requestHeaders.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || requestHeaders.get("host")?.trim() || "";
  const forwardedProtocol = requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProtocol === "http" ? "http" : "https";
  const searchParams = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach((entry) => searchParams.append(key, entry));
    } else {
      searchParams.append(key, value);
    }
  });
  const queryString = searchParams.toString();
  const relativeUrl = `${path}${queryString ? `?${queryString}` : ""}`;
  return host ? `${protocol}://${host}${relativeUrl}` : relativeUrl;
}

function isMissingCmsPageContent(content: AppShellContent): boolean {
  if (hasRenderableContent(content) || content.contentHash) {
    return false;
  }
  const error = content.error?.toLowerCase() ?? "";
  return error.includes("content not found for slug");
}

function allowRuntimeOriginFallback(): boolean {
  const value = process.env.DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH;
  if (!value) {
    return false;
  }

  const normalized = value.trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(normalized);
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

function resolveAccessDeniedActionConfig(): {
  label?: string;
  url?: string;
} {
  const label = asNonEmptyString(process.env.APP_ACCESS_DENIED_ACTION_LABEL);
  const url = asNonEmptyString(process.env.APP_ACCESS_DENIED_ACTION_URL);
  if (!label || !url) {
    return {};
  }
  return { label, url };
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

function resolveRequestProtocol(requestHeaders: Headers): string {
  const rawProtocol = asNonEmptyString(requestHeaders.get("x-forwarded-proto"));
  if (!rawProtocol) {
    return "https";
  }

  const preferred = rawProtocol.split(",")[0]?.trim().toLowerCase();
  if (preferred === "http" || preferred === "http:") {
    return "http";
  }
  if (preferred === "https" || preferred === "https:") {
    return "https";
  }
  return "https";
}

function resolveRuntimeGraphqlHttpUrl(requestHeaders: Headers): string {
  const explicit = asNonEmptyString(process.env.APP_GRAPHQL_HTTP_URL);
  if (explicit) {
    return explicit;
  }

  const host = asNonEmptyString(requestHeaders.get("x-forwarded-host"))
    || asNonEmptyString(requestHeaders.get("host"));

  if (!host) {
    return "/graphql";
  }

  const protocol = resolveRequestProtocol(requestHeaders);
  return `${protocol}://${host}/graphql`;
}

function resolveRequestOrigin(requestHeaders: Headers): string {
  const host = asNonEmptyString(requestHeaders.get("x-forwarded-host"))
    || asNonEmptyString(requestHeaders.get("host"));
  if (!host) {
    return "";
  }
  return `${resolveRequestProtocol(requestHeaders)}://${host}`;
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
  gatewayCodeParam?: string;
  gatewayStartPath?: string;
  redirectUri?: string;
}): string {
  const gatewayUrlJson = JSON.stringify((options.gatewayUrl ?? "").trim());
  const gatewayAppSlugJson = JSON.stringify((options.gatewayAppSlug ?? "").trim());
  const gatewayCodeParamJson = JSON.stringify((options.gatewayCodeParam ?? "").trim());
  const gatewayStartPathJson = JSON.stringify((options.gatewayStartPath ?? "/start").trim() || "/start");
  const redirectUriJson = JSON.stringify((options.redirectUri ?? "").trim());
  const accessStorageKeyJson = JSON.stringify(AUTH_RUNTIME_ACCESS_TOKEN_STORAGE_KEY);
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

  function parseAccessTokenExpiryMs(accessToken) {
    var payload = decodeJwtPayload(accessToken);
    var rawExp = payload.exp;
    if (typeof rawExp !== "number" || !isFinite(rawExp) || rawExp <= 0) {
      return null;
    }
    return Math.floor(rawExp * 1000);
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

  function hasAuthCallbackParams() {
    try {
      var activeUrl = new URL(window.location.href);
      var codeParam = normalize(${gatewayCodeParamJson}) || "gateway_code";
      return Boolean(
        normalize(activeUrl.searchParams.get(codeParam)) ||
        normalize(activeUrl.searchParams.get("code")) ||
        normalize(activeUrl.searchParams.get("error"))
      );
    } catch (_error) {
      return false;
    }
  }

  function resolveAuthCallbackUrl() {
    var explicit = normalize(${redirectUriJson});
    if (explicit) {
      return explicit;
    }
    try {
      return new URL("/auth/callback", window.location.origin).toString();
    } catch (_error) {
      return window.location.origin + "/auth/callback";
    }
  }

  function rememberReturnToCurrentPage() {
    try {
      window.sessionStorage.setItem("suncoast.auth.return_to", window.location.href);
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
      target.searchParams.set("return_to", resolveAuthCallbackUrl());
      window.location.assign(target.toString());
      return true;
    } catch (_error) {
      return false;
    }
  }

  if (hasAuthCallbackParams()) {
    return;
  }

  var accessToken = readLocalStorageValue(${accessStorageKeyJson});
  var hasUsableAccessToken = shouldTreatTokenAsUsable(accessToken);
  var shouldForceLogin = !hasUsableAccessToken;

  if (!shouldForceLogin) {
    return;
  }

  if (shouldSkipForRecentAttempt()) {
    return;
  }

  rememberReturnToCurrentPage();

  if (redirectToGateway()) {
    markAttempt("missing-token");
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

function sanitizeRumConfigForBrowser(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!key || key.startsWith("__")) {
      continue;
    }
    if (entry === undefined || entry === null) {
      continue;
    }
    if (typeof entry === "string" && /<|>/.test(entry)) {
      continue;
    }
    result[key] = entry;
  }
  return result;
}

function normalizeOpenObserveRumConfig(value: Record<string, unknown>): Record<string, unknown> {
  const normalized = sanitizeRumConfigForBrowser(value);
  if (typeof normalized.trackViews === "boolean" && typeof normalized.trackViewsManually !== "boolean") {
    normalized.trackViewsManually = !normalized.trackViews;
  }

  if (typeof normalized.trackViews !== "boolean") {
    normalized.trackViews = true;
  }
  if (typeof normalized.trackResources !== "boolean") {
    normalized.trackResources = true;
  }
  if (typeof normalized.trackLongTasks !== "boolean") {
    normalized.trackLongTasks = true;
  }
  if (typeof normalized.trackUserInteractions !== "boolean") {
    normalized.trackUserInteractions = true;
  }
  if (typeof normalized.sessionSampleRate !== "number") {
    normalized.sessionSampleRate = 100;
  }
  if (typeof normalized.sessionReplaySampleRate !== "number") {
    normalized.sessionReplaySampleRate = 100;
  }
  if (typeof normalized.defaultPrivacyLevel !== "string") {
    normalized.defaultPrivacyLevel = "allow";
  }
  if (typeof normalized.forwardErrorsToLogs !== "boolean") {
    normalized.forwardErrorsToLogs = true;
  }
  if (typeof normalized.silentMultipleInit !== "boolean") {
    normalized.silentMultipleInit = true;
  }

  if (typeof normalized.proxy !== "string" && typeof normalized.endpoint === "string") {
    const endpoint = normalized.endpoint.trim();
    if (endpoint) {
      normalized.proxy = endpoint;
    }
  }

  if (typeof normalized.proxy === "string") {
    const trimmedProxy = normalized.proxy.trim();
    if (!trimmedProxy) {
      delete normalized.proxy;
    } else {
      normalized.proxy = trimmedProxy;
    }
  }

  return normalized;
}

function hasOpenObserveRumConfigValue(value: unknown): boolean {
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (typeof value === "boolean") {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((entry) => hasOpenObserveRumConfigValue(entry));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).some(
      ([key, entry]) => !key.startsWith("__") && hasOpenObserveRumConfigValue(entry),
    );
  }
  return false;
}

function hasOpenObserveRumConfig(config: Record<string, unknown>): boolean {
  return Object.entries(config).some(
    ([key, value]) => !key.startsWith("__") && hasOpenObserveRumConfigValue(value),
  );
}

function normalizeBrowserScriptUrl(value: unknown): string {
  const candidate = asNonEmptyString(typeof value === "string" ? value : undefined);
  if (!candidate || /[<>\\]/.test(candidate)) {
    return "";
  }
  if (/^https?:\/\//i.test(candidate)) {
    return candidate;
  }
  if (candidate.startsWith("/") && !candidate.startsWith("//")) {
    return candidate;
  }
  return "";
}

function normalizeScriptUrlForComparison(value: string, requestOrigin: string): string {
  const normalized = normalizeBrowserScriptUrl(value);
  if (!normalized) {
    return "";
  }

  try {
    return new URL(normalized, requestOrigin || "https://app.local").href;
  } catch {
    return normalized;
  }
}

function collectRenderedScriptUrls(html: string, requestOrigin: string): Set<string> {
  const scriptUrls = new Set<string>();
  const scriptTagPattern =
    /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+))[^>]*>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptTagPattern.exec(html))) {
    const normalized = normalizeScriptUrlForComparison(
      match[1] ?? match[2] ?? match[3] ?? "",
      requestOrigin,
    );
    if (normalized) {
      scriptUrls.add(normalized);
    }
  }

  return scriptUrls;
}

function renderedHtmlHasScriptUrl(
  scriptUrls: Set<string>,
  scriptUrl: string,
  requestOrigin: string,
): boolean {
  const normalized = normalizeScriptUrlForComparison(scriptUrl, requestOrigin);
  return Boolean(normalized && scriptUrls.has(normalized));
}

function resolveOpenObserveLogsScriptUrl(
  openObserveRumConfig: Record<string, unknown>,
  openObserveRumScriptUrl: string,
): string {
  const candidates = [
    openObserveRumConfig.logsScriptUrl,
    openObserveRumConfig.browserLogsScriptUrl,
    openObserveRumConfig.openObserveLogsScriptUrl,
    openObserveRumConfig.__logsScriptUrl,
  ];

  for (const candidate of candidates) {
    const normalized = normalizeBrowserScriptUrl(candidate);
    if (normalized) {
      return normalized;
    }
  }

  const rumScriptUrl = normalizeBrowserScriptUrl(openObserveRumScriptUrl);
  if (!rumScriptUrl || !/openobserve-rum\.js(?:[?#].*)?$/i.test(rumScriptUrl)) {
    return "";
  }
  return rumScriptUrl.replace(/openobserve-rum\.js(?=([?#].*)?$)/i, "openobserve-logs.js");
}

function normalizePath(value: unknown): string {
  const normalized = asNonEmptyString(typeof value === "string" ? value : undefined);
  if (!normalized) {
    return "";
  }
  const compact = normalized.trim();
  if (!compact.startsWith("/")) {
    return "";
  }
  if (/^\/\/[^/]/.test(compact)) {
    return "";
  }
  return compact.replace(/\/+$/, "").replace(/\/+\//g, "/");
}

function resolveOpenObserveRumEndpoint(
  openObserveRumConfig: Record<string, unknown>,
  fallbackEndpoint: string,
): string {
  const normalizeRumEndpoint = (rawEndpoint: unknown): string => {
    const normalized = asNonEmptyString(
      typeof rawEndpoint === "string" ? rawEndpoint : undefined,
    );
    if (!normalized) {
      return "";
    }

    const withoutQuery = normalized.split(/[?#]/, 1)[0].trim();
    if (!withoutQuery) {
      return "";
    }

    if (withoutQuery.startsWith("/")) {
      const noQuery = normalizePath(withoutQuery);
      const lowerNoQuery = noQuery.toLowerCase();
      if (lowerNoQuery === "/") {
        return "/v1/rum";
      }
      if (lowerNoQuery.includes("/v1/rum")) {
        return noQuery;
      }
      return `${noQuery}/v1/rum`;
    }

    return "";
  };

  const normalizedFallback = asNonEmptyString(fallbackEndpoint);
  const fallback = normalizeRumEndpoint(normalizedFallback);
  if (fallback) {
    return fallback;
  }

  const candidates = [
    openObserveRumConfig.endpoint,
    openObserveRumConfig.ingestUrl,
    openObserveRumConfig.ingest_url,
    openObserveRumConfig.endpointUrl,
    openObserveRumConfig.url,
  ];

  for (const candidate of candidates) {
    const normalized = normalizeRumEndpoint(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return "";
}

function resolveOpenObserveLogsEndpoint(
  openObserveRumConfig: Record<string, unknown>,
  fallbackEndpoint: string,
  rumEndpoint: string,
): string {
  const normalizeLogsEndpoint = (rawEndpoint: unknown): string => {
    const normalized = asNonEmptyString(
      typeof rawEndpoint === "string" ? rawEndpoint : undefined,
    );
    if (!normalized) {
      return "";
    }

    const withoutQuery = normalized.split(/[?#]/, 1)[0].trim();
    if (!withoutQuery || !withoutQuery.startsWith("/")) {
      return "";
    }

    const noQuery = normalizePath(withoutQuery);
    const lowerNoQuery = noQuery.toLowerCase();
    if (lowerNoQuery === "/") {
      return "/api/log/events/v1/logs";
    }
    if (lowerNoQuery.includes("/v1/logs")) {
      return noQuery;
    }
    if (lowerNoQuery.endsWith("/v1/rum")) {
      return `${noQuery.slice(0, -4)}logs`;
    }
    return `${noQuery}/v1/logs`;
  };

  const fallback = normalizeLogsEndpoint(fallbackEndpoint);
  if (fallback) {
    return fallback;
  }

  const candidates = [
    openObserveRumConfig.logsEndpoint,
    openObserveRumConfig.logsIngestUrl,
    openObserveRumConfig.logs_ingest_url,
    openObserveRumConfig.logsEndpointUrl,
    openObserveRumConfig.logsUrl,
  ];

  for (const candidate of candidates) {
    const normalized = normalizeLogsEndpoint(candidate);
    if (normalized) {
      return normalized;
    }
  }

  const normalizedRumEndpoint = normalizeLogsEndpoint(rumEndpoint);
  return normalizedRumEndpoint || "/api/log/events/v1/logs";
}

function buildOpenObserveRumBootstrapScript(
  openObserveRumConfig: Record<string, unknown>,
  fallbackEndpoint: string,
  fallbackLogsEndpoint: string,
  rumScriptUrl: string,
  logsScriptUrl: string,
  nonce?: string,
): string {
  const sanitized = normalizeOpenObserveRumConfig(openObserveRumConfig);
  const endpoint = resolveOpenObserveRumEndpoint(sanitized, fallbackEndpoint);
  const logsEndpoint = resolveOpenObserveLogsEndpoint(sanitized, fallbackLogsEndpoint, endpoint);
  if (!endpoint) {
    return "";
  }

  const config = {
    ...sanitized,
    endpoint,
  } as { endpoint: string; proxy?: string; [key: string]: unknown };
  delete config.logsScriptUrl;
  delete config.browserLogsScriptUrl;
  delete config.openObserveLogsScriptUrl;
  delete config.__logsScriptUrl;

  const configJson = JSON.stringify(config);
  const endpointJson = JSON.stringify(endpoint);
  const logsEndpointJson = JSON.stringify(logsEndpoint);
  const rumScriptUrlJson = JSON.stringify(rumScriptUrl);
  const logsScriptUrlJson = JSON.stringify(logsScriptUrl);
  const nonceJson = JSON.stringify(nonce ?? "");

  return `(function () {
    var root = document.getElementById("cms-root");
    if (!root) {
      return;
    }

    var config = ${configJson};
    var rumEndpoint = ${endpointJson};
    var logsEndpoint = ${logsEndpointJson};
    var rumScriptUrl = ${rumScriptUrlJson};
    var logsScriptUrl = ${logsScriptUrlJson};
    var scriptNonce = ${nonceJson};
    if (!config || typeof config !== "object") {
      return;
    }
    if (window.__SUNCOAST_OPENOBSERVE_BOOTSTRAPPED__) {
      return;
    }
    window.__SUNCOAST_OPENOBSERVE_BOOTSTRAPPED__ = true;

    function buildSdkProxy(options) {
      var targetPath =
        options && typeof options.path === "string" ? options.path.trim() : "";
      var parameters =
        options && typeof options.parameters === "string" ? options.parameters.trim() : "";
      var target = parameters ? targetPath + "?" + parameters : targetPath;
      var localEndpoint = /\\/logs(?:$|[/?#])/.test(targetPath) ? logsEndpoint : rumEndpoint;
      var separator = localEndpoint.indexOf("?") >= 0 ? "&" : "?";
      var proxyUrl = localEndpoint + separator + "o2forward=" + encodeURIComponent(target);
      var site = resolveDirectIntakeSite();
      if (site) {
        proxyUrl += "&o2site=" + encodeURIComponent(site);
      }
      return proxyUrl;
    }

    function normalizeSiteHostname(site) {
      if (!site || typeof site !== "string") {
        return "";
      }
      var source = site.trim();
      if (!source || source.indexOf("//") === 0) {
        return "";
      }
      try {
        var parsed = new URL(/^https?:\\/\\//i.test(source) ? source : "https://" + source);
        return parsed.hostname.toLowerCase();
      } catch (_error) {
        return "";
      }
    }

    function isCurrentPageHost(site) {
      var siteHostname = normalizeSiteHostname(site);
      return !!siteHostname && siteHostname === window.location.hostname.toLowerCase();
    }

    function resolveDirectIntakeSite() {
      var candidates = [
        config.directIntakeSite,
        config.openobserveIntakeSite,
        config.openObserveIntakeSite,
        config.site,
      ];
      for (var index = 0; index < candidates.length; index++) {
        var candidate = typeof candidates[index] === "string" ? candidates[index].trim() : "";
        if (candidate && !isCurrentPageHost(candidate)) {
          return candidate;
        }
      }
      return "";
    }

    config.proxy = buildSdkProxy;

    var configuredBeforeSend = typeof config.beforeSend === "function" ? config.beforeSend : null;
    var pendingMfeErrors = [];
    var maxPendingMfeErrors = 25;
    var mfeBundleUrlPattern =
      /\\/assets\\/modules\\/(preview|prod)\\/([^/?#\\s)]+)\\/([^/?#\\s)]+)\\/bundle\\.js(?:[?#][^\\s)]*)?/i;

    function asTelemetryRecord(value) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return {};
      }
      return value;
    }

    function normalizeTelemetryString(value) {
      return typeof value === "string" ? value.trim() : "";
    }

    function firstNonEmptyString() {
      for (var index = 0; index < arguments.length; index++) {
        var normalized = normalizeTelemetryString(arguments[index]);
        if (normalized) {
          return normalized;
        }
      }
      return "";
    }

    function normalizeTelemetryVersion(value) {
      return normalizeTelemetryString(value).replace(/_/g, ".");
    }

    function telemetryVersionMajor(value) {
      var version = normalizeTelemetryVersion(value);
      return version ? version.split(".")[0] || "" : "";
    }

    function telemetryVersionPart(value, index) {
      var version = normalizeTelemetryVersion(value);
      return version ? version.split(".")[index] || "" : "";
    }

    function matchUserAgentVersion(userAgent, pattern) {
      var match = pattern.exec(userAgent);
      return normalizeTelemetryVersion(match && match[1]);
    }

    function parseBrowserFromUserAgent(userAgent) {
      var browserChecks = [
        ["Microsoft Edge", /\\bEdgA?\\/([0-9._]+)/i],
        ["Opera", /\\b(?:OPR|Opera)\\/([0-9._]+)/i],
        ["Samsung Internet", /\\bSamsungBrowser\\/([0-9._]+)/i],
        ["Chrome", /\\b(?:Chrome|CriOS|HeadlessChrome)\\/([0-9._]+)/i],
        ["Firefox", /\\b(?:Firefox|FxiOS)\\/([0-9._]+)/i],
        ["Safari", /\\bVersion\\/([0-9._]+).*?\\bSafari\\//i],
        ["Internet Explorer", /\\b(?:MSIE\\s|rv:)([0-9._]+)/i],
      ];

      for (var index = 0; index < browserChecks.length; index++) {
        var browserName = browserChecks[index][0];
        var browserVersion = matchUserAgentVersion(userAgent, browserChecks[index][1]);
        if (browserVersion) {
          return {
            browserName: browserName,
            browserVersion: browserVersion,
            browserVersionMajor: telemetryVersionMajor(browserVersion),
            browserVersionMinor: telemetryVersionPart(browserVersion, 1),
            browserVersionPatch: telemetryVersionPart(browserVersion, 2),
          };
        }
      }

      if (/\\b(bot|crawler|spider|crawling|facebookexternalhit|slurp)\\b/i.test(userAgent)) {
        return { browserName: "Bot" };
      }
      return {};
    }

    function parseOsFromUserAgent(userAgent) {
      var osChecks = [
        ["iOS", /\\b(?:iPhone OS|CPU OS)\\s([0-9_]+)/i],
        ["Android", /\\bAndroid\\s([0-9.]+)/i],
        ["Chrome OS", /\\bCrOS\\s+[^\\s]+\\s+([0-9.]+)/i],
        ["macOS", /\\bMac OS X\\s([0-9_]+)/i],
        ["Windows", /\\bWindows NT\\s([0-9.]+)/i],
      ];

      for (var index = 0; index < osChecks.length; index++) {
        var osName = osChecks[index][0];
        var osVersion = matchUserAgentVersion(userAgent, osChecks[index][1]);
        if (osVersion) {
          return {
            osName: osName,
            osVersion: osVersion,
            osVersionMajor: telemetryVersionMajor(osVersion),
            osVersionMinor: telemetryVersionPart(osVersion, 1),
            osVersionPatch: telemetryVersionPart(osVersion, 2),
          };
        }
      }

      if (/\\bLinux\\b/i.test(userAgent)) {
        return { osName: "Linux" };
      }
      return {};
    }

    function parseDeviceTypeFromUserAgent(userAgent) {
      if (/\\b(bot|crawler|spider|crawling|facebookexternalhit|slurp)\\b/i.test(userAgent)) {
        return "bot";
      }
      if (/\\b(iPad|Tablet)\\b/i.test(userAgent) || (/\\bAndroid\\b/i.test(userAgent) && !/\\bMobile\\b/i.test(userAgent))) {
        return "tablet";
      }
      if (/\\b(Mobile|iPhone|iPod|Android)\\b/i.test(userAgent)) {
        return "mobile";
      }
      return "desktop";
    }

    function buildBrowserSessionContext() {
      var context = {};
      if (typeof navigator === "undefined") {
        return context;
      }
      var userAgent = normalizeTelemetryString(navigator.userAgent);
      if (!userAgent) {
        return context;
      }
      var browser = parseBrowserFromUserAgent(userAgent);
      var os = parseOsFromUserAgent(userAgent);
      setContextString(context, "browser_name", browser.browserName);
      setContextString(context, "browser_version", browser.browserVersion);
      setContextString(context, "browser_version_major", browser.browserVersionMajor);
      setContextString(context, "browser_version_minor", browser.browserVersionMinor);
      setContextString(context, "browser_version_patch", browser.browserVersionPatch);
      setContextString(context, "os_name", os.osName);
      setContextString(context, "os_version", os.osVersion);
      setContextString(context, "os_version_major", os.osVersionMajor);
      setContextString(context, "os_version_minor", os.osVersionMinor);
      setContextString(context, "os_version_patch", os.osVersionPatch);
      var deviceType = parseDeviceTypeFromUserAgent(userAgent);
      setContextString(context, "device_type", deviceType);
      setContextString(context, "user_agent_user_agent_family", browser.browserName);
      setContextString(context, "user_agent_user_agent_major", browser.browserVersionMajor);
      setContextString(context, "user_agent_user_agent_minor", browser.browserVersionMinor);
      setContextString(context, "user_agent_user_agent_patch", browser.browserVersionPatch);
      setContextString(context, "user_agent_os_family", os.osName);
      setContextString(context, "user_agent_os_major", os.osVersionMajor);
      setContextString(context, "user_agent_os_minor", os.osVersionMinor);
      setContextString(context, "user_agent_os_patch", os.osVersionPatch);
      setContextString(context, "user_agent_device_family", deviceType);
      return context;
    }

    function applyBrowserSessionContext(event) {
      if (!event || typeof event !== "object") {
        return;
      }
      var browserContext = buildBrowserSessionContext();
      if (!Object.keys(browserContext).length) {
        return;
      }
      event.context = Object.assign({}, browserContext, asTelemetryRecord(event.context));
    }

    function decodeUrlPathSegment(value) {
      var normalized = normalizeTelemetryString(value);
      if (!normalized) {
        return "";
      }
      try {
        return decodeURIComponent(normalized);
      } catch (_error) {
        return normalized;
      }
    }

    function findMfeBundleContext(source) {
      var normalized = normalizeTelemetryString(source);
      if (!normalized) {
        return null;
      }
      var match = mfeBundleUrlPattern.exec(normalized);
      if (!match) {
        return null;
      }
      return {
        channel: match[1] === "prod" ? "prod" : "preview",
        moduleKey: decodeUrlPathSegment(match[2]),
        moduleVersion: decodeUrlPathSegment(match[3]),
      };
    }

    function readMfeBuildInfo(moduleKey) {
      var normalizedModuleKey = normalizeTelemetryString(moduleKey);
      if (!normalizedModuleKey) {
        return {};
      }
      var lookup = window.__SUNCOAST_GET_MFE_BUILD_INFO__;
      if (typeof lookup !== "function") {
        return {};
      }
      try {
        var match = lookup(normalizedModuleKey);
        return asTelemetryRecord(match);
      } catch (_error) {
        return {};
      }
    }

    function buildMfeTelemetryContext(context) {
      var telemetryContext = asTelemetryRecord(context);
      var moduleKey = firstNonEmptyString(
        telemetryContext.moduleKey,
        telemetryContext.module_key,
        telemetryContext.mfeModuleKey,
        telemetryContext.mfe_module_key,
        telemetryContext.service,
      );
      var buildInfo = moduleKey ? readMfeBuildInfo(moduleKey) : {};
      var moduleVersion = firstNonEmptyString(
        telemetryContext.moduleVersion,
        telemetryContext.module_version,
        telemetryContext.mfeModuleVersion,
        telemetryContext.mfe_module_version,
        buildInfo.moduleVersion,
      );
      var buildVersion = firstNonEmptyString(
        telemetryContext.buildVersion,
        telemetryContext.build_version,
        telemetryContext.mfeBuildVersion,
        telemetryContext.mfe_build_version,
        buildInfo.buildVersion,
        moduleVersion,
      );
      var enriched = Object.assign({}, telemetryContext);
      if (moduleKey) {
        enriched.mfe_module_key = moduleKey;
        enriched.mfe_openobserve_service = moduleKey;
      }
      if (moduleVersion) {
        enriched.mfe_module_version = moduleVersion;
      }
      if (buildVersion) {
        enriched.mfe_build_version = buildVersion;
        enriched.mfe_openobserve_version = buildVersion;
      }
      if (normalizeTelemetryString(buildInfo.buildCommit)) {
        enriched.mfe_build_commit = normalizeTelemetryString(buildInfo.buildCommit);
      }
      if (normalizeTelemetryString(buildInfo.buildTimestamp)) {
        enriched.mfe_build_timestamp = normalizeTelemetryString(buildInfo.buildTimestamp);
      }
      if (normalizeTelemetryString(buildInfo.buildMode)) {
        enriched.mfe_build_mode = normalizeTelemetryString(buildInfo.buildMode);
      }
      return enriched;
    }

    function applyMfeSourceMapContext(event) {
      if (!event || event.type !== "error") {
        return;
      }
      var eventContext = asTelemetryRecord(event.context);
      var errorContext = asTelemetryRecord(event.error);
      var resourceContext = asTelemetryRecord(errorContext.resource);
      var stackContext =
        findMfeBundleContext(errorContext.stack) ||
        findMfeBundleContext(resourceContext.url);
      var moduleKey = firstNonEmptyString(
        eventContext.mfe_openobserve_service,
        eventContext.mfe_module_key,
        eventContext.moduleKey,
        stackContext && stackContext.moduleKey,
      );
      var buildInfo = moduleKey ? readMfeBuildInfo(moduleKey) : {};
      var version = firstNonEmptyString(
        eventContext.mfe_openobserve_version,
        eventContext.mfe_build_version,
        buildInfo.buildVersion,
        stackContext && stackContext.moduleVersion,
        eventContext.mfe_module_version,
      );
      if (!moduleKey || !version) {
        return;
      }
      event.service = moduleKey;
      event.version = version;
      var enrichedContext = Object.assign({}, eventContext, {
        mfe_module_key: moduleKey,
        mfe_openobserve_service: moduleKey,
        mfe_openobserve_version: version,
      });
      if (normalizeTelemetryString(buildInfo.moduleVersion)) {
        enrichedContext.mfe_module_version = normalizeTelemetryString(buildInfo.moduleVersion);
      }
      if (normalizeTelemetryString(buildInfo.buildCommit)) {
        enrichedContext.mfe_build_commit = normalizeTelemetryString(buildInfo.buildCommit);
      }
      if (normalizeTelemetryString(buildInfo.buildTimestamp)) {
        enrichedContext.mfe_build_timestamp = normalizeTelemetryString(buildInfo.buildTimestamp);
      }
      if (normalizeTelemetryString(buildInfo.buildMode)) {
        enrichedContext.mfe_build_mode = normalizeTelemetryString(buildInfo.buildMode);
      }
      if (stackContext && stackContext.channel) {
        enrichedContext.mfe_registry_channel = stackContext.channel;
      }
      if (stackContext && stackContext.moduleVersion) {
        enrichedContext.mfe_registry_version = stackContext.moduleVersion;
      }
      event.context = enrichedContext;
    }

    function resolveRumErrorApi() {
      var candidates = [
        rumApi,
        window.openobserveRum,
        window.O2Rum,
        window.OpenObserve,
        window.Openobserve,
        window.O2,
        window.OO_RUM,
      ];
      for (var index = 0; index < candidates.length; index++) {
        var candidate = candidates[index];
        if (candidate && typeof candidate === "object" && typeof candidate.addError === "function") {
          return candidate;
        }
      }
      return null;
    }

    function emitMfeError(error, telemetryContext) {
      var api = resolveRumErrorApi();
      if (!api) {
        return false;
      }
      try {
        api.addError(error, telemetryContext);
        return true;
      } catch (_error) {
        return false;
      }
    }

    function flushPendingMfeErrors() {
      if (!pendingMfeErrors.length) {
        return;
      }
      var remaining = [];
      for (var index = 0; index < pendingMfeErrors.length; index++) {
        var pending = pendingMfeErrors[index];
        if (!emitMfeError(pending.error, pending.context)) {
          remaining.push(pending);
        }
      }
      pendingMfeErrors = remaining.slice(-maxPendingMfeErrors);
    }

    config.beforeSend = function (event, context) {
      applyBrowserSessionContext(event);
      applyMfeSourceMapContext(event);
      if (configuredBeforeSend) {
        try {
          return configuredBeforeSend(event, context) !== false;
        } catch (_error) {
          return true;
        }
      }
      return true;
    };

    window.__SUNCOAST_REPORT_MFE_ERROR__ = function (error, context) {
      var telemetryContext = buildMfeTelemetryContext(asTelemetryRecord(context));
      if (!emitMfeError(error, telemetryContext) && pendingMfeErrors.length < maxPendingMfeErrors) {
        pendingMfeErrors.push({ error: error, context: telemetryContext });
      }
    };

    try {
      root.dataset.openobserveRumConfig = JSON.stringify(config);
    } catch (_error) {}

    function userFromProfile(profile) {
      if (!profile || typeof profile !== "object") {
        return null;
      }
      var id = "";
      if (typeof profile.sub === "string" && profile.sub.trim()) {
        id = profile.sub.trim();
      } else if (typeof profile.email === "string" && profile.email.trim()) {
        id = profile.email.trim();
      } else if (
        typeof profile.preferredUsername === "string" &&
        profile.preferredUsername.trim()
      ) {
        id = profile.preferredUsername.trim();
      }
      if (!id) {
        return null;
      }
      var user = { id: id };
      if (typeof profile.name === "string" && profile.name.trim()) {
        user.name = profile.name.trim();
      } else if (
        typeof profile.preferredUsername === "string" &&
        profile.preferredUsername.trim()
      ) {
        user.name = profile.preferredUsername.trim();
      }
      if (typeof profile.email === "string" && profile.email.trim()) {
        user.email = profile.email.trim();
      }
      return user;
    }

    function applyUserContext(user) {
      var apis = [window.openobserveRum, window.O2Rum, window.OO_RUM, window.openobserveLogs, window.OO_LOGS];
      for (var index = 0; index < apis.length; index++) {
        var api = apis[index];
        if (!api || typeof api !== "object") {
          continue;
        }
        try {
          if (user && typeof api.setUser === "function") {
            api.setUser(user);
          } else if (!user && typeof api.clearUser === "function") {
            api.clearUser();
          }
        } catch (_error) {}
      }
    }

    function setContextString(context, key, value) {
      var normalized = typeof value === "string" ? value.trim() : "";
      if (normalized) {
        context[key] = normalized;
      }
    }

    function setContextBoolean(context, key, value) {
      if (value === "true") {
        context[key] = true;
      } else if (value === "false") {
        context[key] = false;
      }
    }

    function buildGlobalContext() {
      var context = {};
      setContextString(context, "rum_application_id", config.applicationId);
      setContextString(context, "rum_service", config.service);
      setContextString(context, "rum_env", config.env);
      setContextString(context, "rum_version", config.version);
      setContextString(context, "site_tag", root.dataset.siteTag);
      setContextString(context, "content_source", root.dataset.source);
      setContextString(context, "content_cache_state", root.dataset.cacheState);
      setContextString(context, "cms_slug", root.dataset.cmsSlug);
      setContextString(context, "cms_language", root.dataset.cmsLanguage);
      setContextString(context, "cms_resolved_language", root.dataset.cmsResolvedLanguage);
      setContextBoolean(context, "cms_language_fallback_used", root.dataset.cmsLanguageFallbackUsed);
      setContextString(context, "release_channel", root.dataset.releaseChannel);
      setContextString(context, "content_hash", root.dataset.contentHash);
      setContextString(context, "layout_chrome", root.dataset.layoutChrome);
      setContextString(context, "shell_build_stamp", root.dataset.shellBuildStamp);
      setContextString(context, "shell_build_version", root.dataset.shellBuildVersion);
      setContextString(context, "shell_build_commit", root.dataset.shellBuildCommit);
      setContextString(context, "shell_build_timestamp", root.dataset.shellBuildTimestamp);
      setContextBoolean(context, "auth_enabled", root.dataset.authEnabled);
      setContextBoolean(context, "force_login_for_page_access", root.dataset.forceLoginForPageAccess);
      Object.assign(context, buildBrowserSessionContext());
      return context;
    }

    function applyGlobalContext() {
      var context = buildGlobalContext();
      var keys = Object.keys(context);
      if (!keys.length) {
        return;
      }
      var apis = [window.openobserveRum, window.O2Rum, window.OO_RUM, window.openobserveLogs, window.OO_LOGS];
      for (var index = 0; index < apis.length; index++) {
        var api = apis[index];
        if (!api || typeof api !== "object") {
          continue;
        }
        try {
          if (typeof api.setGlobalContextProperty === "function") {
            for (var keyIndex = 0; keyIndex < keys.length; keyIndex++) {
              var key = keys[keyIndex];
              api.setGlobalContextProperty(key, context[key]);
            }
          } else if (typeof api.setGlobalContext === "function") {
            var existing = {};
            if (typeof api.getGlobalContext === "function") {
              try {
                var current = api.getGlobalContext();
                if (current && typeof current === "object") {
                  existing = current;
                }
              } catch (_readError) {}
            }
            api.setGlobalContext(Object.assign({}, existing, context));
          }
        } catch (_error) {}
      }
    }

    function applyRuntimeUserContext() {
      var runtime = window.__SUNCOAST_RUNTIME__;
      var auth = runtime && typeof runtime === "object" ? runtime.auth : null;
      var profile = auth && typeof auth === "object" ? auth.profile || auth.user : null;
      var isLoggedIn = auth && typeof auth === "object" ? !!auth.isLoggedIn : false;
      applyUserContext(isLoggedIn ? userFromProfile(profile) : null);
    }

    window.addEventListener("suncoast-auth-state", function (event) {
      var detail = event && event.detail && typeof event.detail === "object" ? event.detail : null;
      if (!detail) {
        return;
      }
      applyUserContext(detail.isLoggedIn ? userFromProfile(detail.profile) : null);
    });

    var rumApi = null;
    var logsApi = null;
    var replayStarted = false;

    function normalizeScriptSrc(src) {
      if (!src || typeof src !== "string") {
        return "";
      }
      try {
        return new URL(src, window.location.href).href;
      } catch (_error) {
        return src;
      }
    }

    function documentHasScript(src) {
      var normalizedSrc = normalizeScriptSrc(src);
      if (!normalizedSrc) {
        return false;
      }
      var scripts = document.querySelectorAll("script[src]");
      for (var index = 0; index < scripts.length; index++) {
        if (normalizeScriptSrc(scripts[index].getAttribute("src") || "") === normalizedSrc) {
          return true;
        }
      }
      return false;
    }

    function loadScriptOnce(src, id) {
      if (!src || typeof src !== "string") {
        return;
      }
      var normalizedSrc = normalizeScriptSrc(src);
      if (!normalizedSrc || documentHasScript(normalizedSrc)) {
        return;
      }
      var loads = window.__SUNCOAST_OPENOBSERVE_SCRIPT_LOADS__;
      if (!loads || typeof loads !== "object") {
        loads = {};
        window.__SUNCOAST_OPENOBSERVE_SCRIPT_LOADS__ = loads;
      }
      if (loads[normalizedSrc]) {
        return;
      }
      loads[normalizedSrc] = true;
      var script = document.createElement("script");
      script.async = true;
      script.src = src;
      script.id = id;
      if (scriptNonce) {
        script.nonce = scriptNonce;
      }
      document.head.appendChild(script);
    }

    function tryInitRum() {
      if (rumApi) {
        return true;
      }
      var initCandidates = [
        window.openobserveRum,
        window.O2Rum,
        window.OpenObserve,
        window.Openobserve,
        window.O2,
        window.OO_RUM,
      ];
      for (var index = 0; index < initCandidates.length; index++) {
        var candidate = initCandidates[index];
        if (!candidate || typeof candidate !== "object") {
          continue;
        }
        if (typeof candidate.init === "function") {
          try {
            candidate.init(config);
            rumApi = candidate;
            window.openobserveRum = candidate;
            window.OO_RUM = candidate;
            return true;
          } catch (_error) {}
        }
      }
      return false;
    }

    function tryInitLogs() {
      if (logsApi) {
        return true;
      }
      var logsConfig = {};
      for (var key in config) {
        if (Object.prototype.hasOwnProperty.call(config, key)) {
          logsConfig[key] = config[key];
        }
      }
      logsConfig.forwardErrorsToLogs = config.forwardErrorsToLogs !== false;
      var initCandidates = [
        window.openobserveLogs,
        window.O2Logs,
        window.OpenObserveLogs,
        window.OpenobserveLogs,
        window.OO_LOGS,
      ];
      for (var index = 0; index < initCandidates.length; index++) {
        var candidate = initCandidates[index];
        if (!candidate || typeof candidate !== "object") {
          continue;
        }
        if (typeof candidate.init === "function") {
          try {
            candidate.init(logsConfig);
            logsApi = candidate;
            window.openobserveLogs = candidate;
            window.OO_LOGS = candidate;
            return true;
          } catch (_error) {}
        }
      }
      return false;
    }

    function afterInit() {
      applyGlobalContext();
      applyRuntimeUserContext();
      flushPendingMfeErrors();
      if (
        !replayStarted &&
        rumApi &&
        typeof rumApi.startSessionReplayRecording === "function" &&
        typeof config.sessionReplaySampleRate === "number" &&
        config.sessionReplaySampleRate > 0
      ) {
        try {
          rumApi.startSessionReplayRecording();
          replayStarted = true;
        } catch (_error) {}
      }
    }

    var attempts = 0;
    var maxAttempts = 60;
    var initialRum = tryInitRum();
    var initialLogs = tryInitLogs();
    if (!initialRum) {
      loadScriptOnce(rumScriptUrl, "cms-openobserve-rum-script");
    }
    if (!initialLogs) {
      loadScriptOnce(logsScriptUrl, "cms-openobserve-logs-script");
    }
    if (initialRum) {
      afterInit();
    }
    if (initialRum && initialLogs) {
      return;
    }

    var intervalId = setInterval(function () {
      attempts += 1;
      var hasRum = tryInitRum();
      var hasLogs = tryInitLogs();
      if (hasRum) {
        afterInit();
      }
      if ((hasRum && hasLogs) || attempts >= maxAttempts) {
        clearInterval(intervalId);
      }
    }, 250);
  })();`;
}

type ClientLogLevel = "debug" | "info" | "warn" | "error";

function asNonEmptyString(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function parseBooleanFlag(value: string | undefined, fallback: boolean): boolean {
  if (!value) {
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

function parseLogLevel(value: string | undefined, fallback: ClientLogLevel): ClientLogLevel {
  if (!value) {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "debug" ||
    normalized === "info" ||
    normalized === "warn" ||
    normalized === "error"
  ) {
    return normalized;
  }
  return fallback;
}

function parseNumberInRange(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

function ensureRenderedScriptNonces(rawHtml: string, nonce: string | undefined): string {
  if (!rawHtml || !nonce) {
    return rawHtml;
  }
  const safeNonce = nonce.trim();
  if (!safeNonce) {
    return rawHtml;
  }

  return rawHtml.replace(/<script\b([^>]*)>/gi, (match, attrs) => {
    const attributes = String(attrs);
    if (/\bnonce\s*=/.test(attributes)) {
      return match;
    }
    if (attributes.trim().length === 0) {
      return `<script nonce="${safeNonce}">`;
    }
    return `<script${attributes} nonce="${safeNonce}">`;
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function resolveShellBuildInfo(): {
  commit: string;
  stamp: string;
  timestamp: string;
  version: string;
} {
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
  return {
    commit,
    stamp: `${version}${commitPart}${timePart}`,
    timestamp: buildTime,
    version,
  };
}

function inferIconMimeType(url: string): string | undefined {
  const normalized = url.trim().toLowerCase();
  const dataMime = normalized.match(/^data:([^;,]+)/);
  if (dataMime?.[1]) {
    return dataMime[1];
  }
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

function buildMetadataIcons(content: AppShellContent): Metadata["icons"] | undefined {
  type IconEntry = { url: string; sizes?: string; type?: string };
  const iconEntries: IconEntry[] = [];
  const normalizeMetadataIconUrl = (
    url: string | undefined,
    kind: CmsIconKind,
  ): string | undefined => {
    const normalizedUrl = asNonEmptyString(url);
    if (!normalizedUrl) return undefined;
    if (isDataImageUrl(normalizedUrl)) {
      return normalizeDataImageUrl(normalizedUrl)
        ?? cmsIconRouteUrl(kind, content.contentHash, content.slug);
    }
    return normalizedUrl;
  };
  const pushIcon = (
    url: string | undefined,
    kind: CmsIconKind,
    sizes?: string,
    type?: string,
  ) => {
    const normalizedUrl = normalizeMetadataIconUrl(url, kind);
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
  const icon16 = asNonEmptyString(content.headIcon16Url) ?? deriveSizedCmsIconUrl(baseIconUrl, 16);
  const icon32 = asNonEmptyString(content.headIcon32Url) ?? deriveSizedCmsIconUrl(baseIconUrl, 32);
  const icon180 =
    asNonEmptyString(content.headIcon180Url) ??
    asNonEmptyString(content.headAppleTouchIconUrl) ??
    deriveSizedCmsIconUrl(baseIconUrl, 180);
  const icon192 = asNonEmptyString(content.headIcon192Url) ?? deriveSizedCmsIconUrl(baseIconUrl, 192);
  const icon512 = asNonEmptyString(content.headIcon512Url) ?? deriveSizedCmsIconUrl(baseIconUrl, 512);
  const iconSvg = asNonEmptyString(content.headIconSvgUrl);
  const shortcut = asNonEmptyString(content.headShortcutIconUrl) ?? baseIconUrl;
  const maskIconUrl = asNonEmptyString(content.headMaskIconUrl);
  const maskIconColor = asNonEmptyString(content.headMaskIconColor);

  pushIcon(icon16, "icon-16", "16x16");
  pushIcon(icon32, "icon-32", "32x32");
  pushIcon(icon192, "icon-192", "192x192");
  pushIcon(icon512, "icon-512", "512x512");
  pushIcon(iconSvg, "icon-svg", undefined, "image/svg+xml");
  pushIcon(baseIconUrl, "icon");

  const metadataIcons: NonNullable<Metadata["icons"]> = {};
  if (iconEntries.length > 0) {
    metadataIcons.icon = iconEntries;
  }

  if (shortcut) {
    const shortcutUrl = normalizeMetadataIconUrl(shortcut, "shortcut");
    if (shortcutUrl) {
      metadataIcons.shortcut = [
        {
          url: shortcutUrl,
          ...(inferIconMimeType(shortcutUrl) ? { type: inferIconMimeType(shortcutUrl) } : {}),
        },
      ];
    }
  }

  if (icon180) {
    const appleUrl = normalizeMetadataIconUrl(icon180, "apple");
    if (appleUrl) {
      metadataIcons.apple = [
        { url: appleUrl, sizes: "180x180", type: inferIconMimeType(appleUrl) },
      ];
    }
  }

  if (maskIconUrl) {
    const maskUrl = normalizeMetadataIconUrl(maskIconUrl, "mask");
    if (maskUrl) {
      metadataIcons.other = [
        {
          rel: "mask-icon",
          url: maskUrl,
          ...(maskIconColor ? { color: maskIconColor } : {}),
        },
      ];
    }
  }

  if (Object.keys(metadataIcons).length > 0) {
    return metadataIcons;
  }
  return undefined;
}

function buildManifestRouteUrl(content: AppShellContent): string {
  const slug = normalizeCmsContentSlug(content.slug);
  const params = new URLSearchParams();
  if (slug && slug !== "home") {
    params.set("slug", slug);
  }
  if (content.contentHash) {
    params.set("cmsv", content.contentHash);
  }
  const query = params.toString();
  return `/api/cms/manifest${query ? `?${query}` : ""}`;
}

function resolveRouteSlugFromParams(params: PageRouteParams | undefined): string | undefined {
  const rawSlug = params?.slug;
  if (Array.isArray(rawSlug)) {
    return normalizeCmsContentSlug(rawSlug.join("/"));
  }
  return normalizeCmsContentSlug(rawSlug);
}

async function resolveRouteSlug(props: PageProps): Promise<string | undefined> {
  const params = await props?.params;
  return resolveRouteSlugFromParams(params);
}

const resolvePageContent = cache(async (
  slug?: string,
  languageCode?: string,
): Promise<AppShellContent> => {
  const cachedContent = await fetchAppShellContent({ slug, languageCode });
  const shouldUseOriginFallback =
    allowRuntimeOriginFallback() && !hasRenderableContent(cachedContent);
  if (shouldUseOriginFallback) {
    return fetchAppShellOriginContent({ slug, languageCode });
  }
  return cachedContent;
});

type ResolvedPageRoute = {
  content: AppShellContent;
  requestedSlug?: string;
  params: Record<string, string>;
};

const resolvePageRoute = cache(async (
  slug?: string,
  languageCode?: string,
): Promise<ResolvedPageRoute> => {
  if (!slug) {
    return { content: await resolvePageContent(undefined, languageCode), params: {} };
  }
  const candidates = buildCmsContentRouteCandidates(slug);
  let exactContent: AppShellContent | undefined;
  for (const candidate of candidates) {
    const content = await resolvePageContent(candidate, languageCode);
    if (candidate === slug) {
      exactContent = content;
    }
    if (hasRenderableContent(content)) {
      return {
        content,
        requestedSlug: slug,
        params: matchCmsContentRoutePattern(candidate, slug) ?? {},
      };
    }
  }
  return {
    content: exactContent ?? await resolvePageContent(slug, languageCode),
    requestedSlug: slug,
    params: {},
  };
});

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const requestHeaders = await headers();
  const slug = await resolveRouteSlug(props);
  const languageCode = resolveCmsLanguageFromAcceptLanguage(
    requestHeaders.get("accept-language"),
  );
  const { content } = await resolvePageRoute(slug, languageCode);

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

  metadata.manifest = content.headManifestUrl ?? buildManifestRouteUrl(content);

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
  if (content.headSplashImageUrl) {
    metadata.appleWebApp = {
      capable: true,
      title: content.headManifestShortName ?? content.headTitle,
    };
  }

  return metadata;
}

export async function generateViewport(props: PageProps): Promise<Viewport> {
  const requestHeaders = await headers();
  const slug = await resolveRouteSlug(props);
  const languageCode = resolveCmsLanguageFromAcceptLanguage(
    requestHeaders.get("accept-language"),
  );
  const { content } = await resolvePageRoute(slug, languageCode);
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

export default async function HomePage(props: PageProps) {
  const requestHeaders = await headers();
  const requestCookies = await cookies();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  const languageCode = resolveCmsLanguageFromAcceptLanguage(
    requestHeaders.get("accept-language"),
  );
  const slug = await resolveRouteSlug(props);
  const pageQuery = await resolvePageQuery(props, requestHeaders);
  const { content, params: routeParams } = await resolvePageRoute(slug, languageCode);

  if (content.renderedHtml.trim().length === 0) {
    if (isMissingCmsPageContent(content)) {
      notFound();
    }
    throw new Error(content.error ?? "No CMS HTML content is configured for this page.");
  }
  const pagePath = slug ? `/${slug}` : "/";
  const pageUrl = resolveOriginalRequestUrl(requestHeaders)
    ?? resolvePageUrl(requestHeaders, pagePath, pageQuery);
  const authorization =
    resolveBearerAuthorization(requestHeaders.get("authorization"))
    ?? resolveCookieBearerAuthorization(
      requestCookies.get(SSR_ACCESS_TOKEN_COOKIE_NAME)?.value,
    );
  const requestRenderedHtml = await renderRequestContextTemplates(
    content.renderedHtml,
    {
      slug: content.slug,
      params: routeParams,
      languageCode: content.resolvedLanguageCode ?? content.languageCode,
      path: pagePath,
      url: pageUrl,
      query: pageQuery,
    },
    authorization,
  );
  const serverRenderedHtml = await renderServerRenderedSections(requestRenderedHtml, {
    slug: content.slug,
    params: routeParams,
    languageCode: content.resolvedLanguageCode ?? content.languageCode,
    path: pagePath,
    url: pageUrl,
    query: pageQuery,
    authorization,
  });
  const renderedHtml = ensureRenderedScriptNonces(serverRenderedHtml, nonce);
  if (!content.themeMode || !content.themeSwitcherPosition || !content.themeSwitcherDockDirection) {
    throw new Error("Required theme/widget settings are missing from CMS page configuration.");
  }
  const defaultThemeMode = content.themeMode;
  const themeSwitcherPosition = content.themeSwitcherPosition;
  const themeSwitcherDockDirection = content.themeSwitcherDockDirection;
  const widgetDockEnabled = content.widgetDockEnabled === true;
  const shellWidgetText = asRecord(content.shellWidgetText?.contentJson);
  const shellWidgetLanguageTag =
    content.shellWidgetText?.resolvedLanguageCode ??
    content.resolvedLanguageCode ??
    content.languageCode;
  const themeStyleMedia = resolveThemeStyleMedia(defaultThemeMode);
  const hasThemeStyles = Boolean(content.themeCssLight || content.themeCssDark);
  const gaMeasurementId = content.analyticsGoogleMeasurementId ?? "";
  const gaBootstrapScript = gaMeasurementId
    ? buildGoogleAnalyticsBootstrapScript(gaMeasurementId)
    : "";
  const cmsOpenObserveRumConfig = asRecord(content.analyticsOpenObserveRumConfig);
  const cmsOpenObserveRumScriptUrl = asNonEmptyString(content.analyticsOpenObserveRumScriptUrl) ?? "";
  const openObserveGlobalEnabled = parseBooleanFlag(
    process.env.APP_LOG_OPENOBSERVE_GLOBAL_ENABLED,
    false,
  );
  const openObserveRumEnabled = Boolean(
    cmsOpenObserveRumScriptUrl ||
      hasOpenObserveRumConfig(cmsOpenObserveRumConfig) ||
      openObserveGlobalEnabled,
  );
  const openObserveRumConfig = openObserveRumEnabled ? { ...cmsOpenObserveRumConfig } : {};
  const openObserveRumScriptUrl = openObserveRumEnabled
    ? cmsOpenObserveRumScriptUrl ||
      asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_RUM_SCRIPT_URL) ||
      ""
    : "";
  const openObserveRumProxyUrl =
    asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_RUM_ENDPOINT) ??
    asNonEmptyString(process.env.APP_LOG_CLIENT_SERVER_ENDPOINT) ??
    "/api/log/events/v1/rum";
  const openObserveLogsProxyUrl =
    asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_LOGS_ENDPOINT) ??
    "/api/log/events/v1/logs";
  const openObserveRumClientToken = asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_CLIENT_TOKEN);
  const openObserveRumApplicationId = asNonEmptyString(
    process.env.APP_LOG_OPENOBSERVE_APPLICATION_ID,
  );
  const openObserveRumSite = asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_SITE);
  const openObserveRumService = asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_SERVICE);
  const openObserveRumEnv = asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_ENV);
  const openObserveRumVersion =
    asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_VERSION) ??
    asNonEmptyString(process.env.APP_BUILD_VERSION) ??
    asNonEmptyString(packageJson && typeof packageJson.version === "string" ? packageJson.version : undefined);
  const openObserveRumOrganizationIdentifier = asNonEmptyString(
    process.env.APP_LOG_OPENOBSERVE_ORGANIZATION_IDENTIFIER,
  );
  const openObserveRumApiVersion = asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_API_VERSION);
  if (openObserveRumClientToken) {
    openObserveRumConfig.clientToken = openObserveRumClientToken;
  }
  if (openObserveRumApplicationId) {
    openObserveRumConfig.applicationId = openObserveRumApplicationId;
  }
  if (openObserveRumSite) {
    openObserveRumConfig.site = openObserveRumSite;
  }
  if (openObserveRumService) {
    openObserveRumConfig.service = openObserveRumService;
  }
  if (openObserveRumEnv) {
    openObserveRumConfig.env = openObserveRumEnv;
  }
  if (openObserveRumVersion) {
    openObserveRumConfig.version = openObserveRumVersion;
  }
  if (openObserveRumOrganizationIdentifier) {
    openObserveRumConfig.organizationIdentifier = openObserveRumOrganizationIdentifier;
  }
  if (openObserveRumApiVersion) {
    openObserveRumConfig.apiVersion = openObserveRumApiVersion;
  }
  if (asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_INSECURE_HTTP)) {
    openObserveRumConfig.insecureHTTP = parseBooleanFlag(
      process.env.APP_LOG_OPENOBSERVE_INSECURE_HTTP,
      false,
    );
  }
  const requestOrigin = resolveRequestOrigin(requestHeaders);
  const renderedScriptUrls = collectRenderedScriptUrls(renderedHtml, requestOrigin);
  const normalizedOpenObserveRumScriptUrl = normalizeBrowserScriptUrl(openObserveRumScriptUrl);
  const openObserveLogsScriptUrl = normalizedOpenObserveRumScriptUrl
    ? resolveOpenObserveLogsScriptUrl(openObserveRumConfig, normalizedOpenObserveRumScriptUrl)
    : "";
  const shouldInjectOpenObserveRumScript =
    Boolean(normalizedOpenObserveRumScriptUrl) &&
    !renderedHtmlHasScriptUrl(
      renderedScriptUrls,
      normalizedOpenObserveRumScriptUrl,
      requestOrigin,
    );
  const shouldInjectOpenObserveLogsScript =
    Boolean(openObserveLogsScriptUrl) &&
    !renderedHtmlHasScriptUrl(renderedScriptUrls, openObserveLogsScriptUrl, requestOrigin);
  const openObserveRumBootstrapScript = normalizedOpenObserveRumScriptUrl
    ? buildOpenObserveRumBootstrapScript(
        openObserveRumConfig,
        openObserveRumProxyUrl ?? "",
        openObserveLogsProxyUrl,
        shouldInjectOpenObserveRumScript ? normalizedOpenObserveRumScriptUrl : "",
        shouldInjectOpenObserveLogsScript ? openObserveLogsScriptUrl : "",
        nonce,
      )
    : "";
  const openObserveUseNpmSdk = openObserveRumEnabled && !normalizedOpenObserveRumScriptUrl
    ? parseBooleanFlag(process.env.APP_LOG_OPENOBSERVE_NPM_SDK_ENABLED, false)
    : false;
  const clientLogMinLevel = parseLogLevel(
    asNonEmptyString(process.env.APP_LOG_CLIENT_MIN_LEVEL) ??
      asNonEmptyString(process.env.NEXT_PUBLIC_SUNCOAST_LOG_LEVEL),
    "debug",
  );
  const rumForwardFromContent =
    typeof openObserveRumConfig.__forwardShellLogs === "boolean"
      ? String(openObserveRumConfig.__forwardShellLogs)
      : asNonEmptyString(
          typeof openObserveRumConfig.__forwardShellLogs === "string"
            ? openObserveRumConfig.__forwardShellLogs
            : undefined,
        );
  const rumEventNameFromContent = asNonEmptyString(
    typeof openObserveRumConfig.__logEventName === "string"
      ? openObserveRumConfig.__logEventName
      : undefined,
  );
  const rumEventMethodPathFromContent = asNonEmptyString(
    typeof openObserveRumConfig.__logEventMethodPath === "string"
      ? openObserveRumConfig.__logEventMethodPath
      : undefined,
  );
  const clientLogRumEnabled = parseBooleanFlag(
    rumForwardFromContent ??
      asNonEmptyString(process.env.APP_LOG_CLIENT_RUM_ENABLED),
    Boolean(normalizedOpenObserveRumScriptUrl || openObserveRumConfig.clientToken),
  );
  const clientLogRumMinLevel = parseLogLevel(
    asNonEmptyString(process.env.APP_LOG_CLIENT_RUM_MIN_LEVEL) ??
      asNonEmptyString(process.env.NEXT_PUBLIC_SUNCOAST_LOG_RUM_MIN_LEVEL),
    "warn",
  );
  const clientLogRumEventName =
    rumEventNameFromContent ??
    asNonEmptyString(process.env.APP_LOG_CLIENT_RUM_EVENT_NAME) ??
    "suncoast.shell.log";
  const clientLogRumEventMethodPath =
    rumEventMethodPathFromContent ??
    asNonEmptyString(process.env.APP_LOG_CLIENT_RUM_EVENT_METHOD_PATH) ??
    "";
  const clientLogServerEnabled = parseBooleanFlag(
    asNonEmptyString(process.env.APP_LOG_CLIENT_SERVER_ENABLED),
    false,
  );
  const clientLogServerMinLevel = parseLogLevel(
    asNonEmptyString(process.env.APP_LOG_CLIENT_SERVER_MIN_LEVEL),
    "warn",
  );
  const clientLogServerEndpoint =
    asNonEmptyString(process.env.APP_LOG_CLIENT_SERVER_ENDPOINT) ?? "/api/log/events";
  const clientLogServerSampleRate = parseNumberInRange(
    asNonEmptyString(process.env.APP_LOG_CLIENT_SERVER_SAMPLE_RATE),
    1,
    0,
    1,
  );
  const clientLogServerBatchSize = Math.floor(
    parseNumberInRange(
      asNonEmptyString(process.env.APP_LOG_CLIENT_SERVER_BATCH_SIZE),
      20,
      1,
      100,
    ),
  );
  const clientLogServerFlushMs = Math.floor(
    parseNumberInRange(
      asNonEmptyString(process.env.APP_LOG_CLIENT_SERVER_FLUSH_MS),
      1500,
      200,
      60000,
    ),
  );
  const clientLogServerMaxQueue = Math.floor(
    parseNumberInRange(
      asNonEmptyString(process.env.APP_LOG_CLIENT_SERVER_MAX_QUEUE),
      200,
      20,
      2000,
    ),
  );
  const runtimeGraphqlHttpUrl = resolveRuntimeGraphqlHttpUrl(requestHeaders);
  const runtimeGraphqlWsUrl = resolveRuntimeGraphqlWsUrl(runtimeGraphqlHttpUrl);
  const moduleRuntimeBootstrapScript = buildModuleRuntimeBootstrapScript();
  const authConfig = resolveAuthRuntimeConfig();
  const accessDeniedActionConfig = resolveAccessDeniedActionConfig();
  const siteTag = resolveSiteTag(process.env.DIRECTUS_CONTENT_SITE_KEY);
  const shellBuildInfo = resolveShellBuildInfo();
  const shellBuildStamp = shellBuildInfo.stamp;
  const layoutChrome = content.layoutChrome ?? "carded";
  const forceLoginForPageAccess = content.forceLoginForPageAccess === true;
  const requiredRoleForPageAccess = forceLoginForPageAccess
    ? (content.requiredRoleForPageAccess ?? "")
    : "";
  const forceLoginBootstrapScript = forceLoginForPageAccess
    ? buildForceLoginBootstrapScript({
        gatewayUrl: authConfig.gatewayUrl,
        gatewayAppSlug: authConfig.gatewayAppSlug,
        gatewayCodeParam: authConfig.gatewayCodeParam,
        gatewayStartPath: authConfig.gatewayStartPath,
        redirectUri: authConfig.redirectUri,
      })
    : "";
  const appleSplashBootstrapScript = buildAppleSplashBootstrapScript(content);

  return (
    <>
      {appleSplashBootstrapScript ? (
        <script
          id="cms-apple-splash-bootstrap"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: appleSplashBootstrapScript }}
        />
      ) : null}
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
        data-app-id={process.env.DIRECTUS_CONTENT_APP_ID || undefined}
        data-site-key={process.env.DIRECTUS_CONTENT_SITE_KEY || undefined}
        data-cms-slug={slug ?? content.slug}
        data-cms-language={content.languageCode}
        data-cms-resolved-language={content.resolvedLanguageCode}
        data-cms-language-fallback-used={content.languageFallbackUsed ? "true" : "false"}
        data-shell-widget-text-content-key={content.shellWidgetText?.contentKey}
        data-shell-widget-text-language={content.shellWidgetText?.resolvedLanguageCode}
        data-shell-widget-text-fallback-used={content.shellWidgetText?.languageFallbackUsed ? "true" : "false"}
        data-release-channel={content.releaseChannel}
        data-content-hash={content.contentHash}
        data-splash-image-url={content.headSplashImageUrl}
        data-shell-build-version={shellBuildInfo.version}
        data-shell-build-commit={shellBuildInfo.commit || undefined}
        data-shell-build-timestamp={shellBuildInfo.timestamp || undefined}
        data-shell-build-stamp={shellBuildStamp}
        data-layout-chrome={layoutChrome}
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
        data-log-client-min-level={clientLogMinLevel}
        data-log-rum-enabled={clientLogRumEnabled ? "true" : "false"}
        data-log-rum-min-level={clientLogRumMinLevel}
        data-log-rum-event-name={clientLogRumEventName}
        data-log-rum-event-method-path={clientLogRumEventMethodPath || undefined}
        data-log-server-enabled={clientLogServerEnabled ? "true" : "false"}
        data-log-server-min-level={clientLogServerMinLevel}
        data-log-server-endpoint={clientLogServerEndpoint}
        data-log-server-sample-rate={String(clientLogServerSampleRate)}
        data-log-server-batch-size={String(clientLogServerBatchSize)}
        data-log-server-flush-ms={String(clientLogServerFlushMs)}
        data-log-server-max-queue={String(clientLogServerMaxQueue)}
        dangerouslySetInnerHTML={{ __html: renderedHtml }}
      />
      <AuthRuntimeInitializer
        allowSsoBootstrap={forceLoginForPageAccess}
        config={authConfig}
      />
      <PageAccessGate
        config={authConfig}
        forceLoginForPageAccess={forceLoginForPageAccess}
        requiredRoleForPageAccess={requiredRoleForPageAccess}
        accessDeniedActionLabel={accessDeniedActionConfig.label}
        accessDeniedActionUrl={accessDeniedActionConfig.url}
      />
      {authConfig.enabled ? <AuthSessionExpiryPopup config={authConfig} /> : null}
      {widgetDockEnabled ? (
        <FloatingWidgetDock
          position={themeSwitcherPosition}
          direction={themeSwitcherDockDirection}
          languageTag={shellWidgetLanguageTag}
          uiText={shellWidgetText}
          accessory={
            <ShellAuthProfileButton
              config={authConfig}
              position={themeSwitcherPosition}
              siteTag={siteTag}
              buildStamp={shellBuildStamp}
            />
          }
        >
          <ShellBrowserNotifications
            config={authConfig}
            position={themeSwitcherPosition}
            showTechnicalDetails={content.releaseChannel === "preview"}
            languageTag={shellWidgetLanguageTag}
            uiText={shellWidgetText}
          />
          <ThemeModeSelector defaultMode={defaultThemeMode} enabled={hasThemeStyles} nonce={nonce} />
        </FloatingWidgetDock>
      ) : (
        <ShellBrowserNotifications
          config={authConfig}
          position={themeSwitcherPosition}
          standalone
          showTechnicalDetails={content.releaseChannel === "preview"}
          languageTag={shellWidgetLanguageTag}
          uiText={shellWidgetText}
        />
      )}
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
      {normalizedOpenObserveRumScriptUrl ? (
        <>
          {openObserveRumBootstrapScript ? (
            <Script
              id="cms-openobserve-rum-bootstrap"
              strategy="afterInteractive"
              nonce={nonce}
              dangerouslySetInnerHTML={{ __html: openObserveRumBootstrapScript }}
            />
          ) : null}
        </>
      ) : null}
      {openObserveUseNpmSdk ? (
        <OpenObserveTelemetry
          authConfig={authConfig}
          config={openObserveRumConfig}
          logsEndpoint={openObserveLogsProxyUrl}
          rumEndpoint={openObserveRumProxyUrl ?? "/api/log/events/v1/rum"}
        />
      ) : null}
    </>
  );
}
