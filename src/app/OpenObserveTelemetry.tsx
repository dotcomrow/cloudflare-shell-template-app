"use client";

import { useEffect, useMemo } from "react";
import { openobserveLogs, type LogsInitConfiguration } from "@openobserve/browser-logs";
import {
  openobserveRum,
  type Context,
  type ContextValue,
  type RumBeforeSend,
  type RumEvent,
  type RumEventDomainContext,
  type RumInitConfiguration,
} from "@openobserve/browser-rum";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import type { AuthProfile, AuthRuntimeConfig, AuthState } from "@lib/auth/types";
import { createClientLogger } from "@lib/cms/logging";

type OpenObserveTelemetryProps = {
  authConfig: AuthRuntimeConfig;
  config: Record<string, unknown>;
  logsEndpoint: string;
  rumEndpoint: string;
};

type OpenObserveUser = {
  id: string;
  name?: string;
  email?: string;
};

type OpenObserveProxyOptions = {
  path?: string;
  parameters?: string;
};

type OpenObserveContextApi = {
  getGlobalContext?: () => Context;
  setGlobalContext?: (context: Context) => void;
  setGlobalContextProperty?: (key: string, value: ContextValue) => void;
};

const log = createClientLogger("openobserve-telemetry");

type SuncoastMfeBuildInfo = {
  moduleKey?: string;
  moduleVersion?: string;
  buildVersion?: string;
  buildCommit?: string;
  buildTimestamp?: string;
  buildMode?: string;
};

type WindowWithOpenObserve = Window & {
  OO_LOGS?: typeof openobserveLogs;
  OO_RUM?: typeof openobserveRum;
  __SUNCOAST_GET_MFE_BUILD_INFO__?: (
    moduleKey?: string,
  ) => SuncoastMfeBuildInfo | Record<string, SuncoastMfeBuildInfo> | null;
  __SUNCOAST_REPORT_MFE_ERROR__?: (error: unknown, context?: Record<string, unknown>) => void;
  openobserveLogs?: typeof openobserveLogs;
  openobserveRum?: typeof openobserveRum;
};

type MutableRumErrorEvent = RumEvent & {
  context?: Record<string, unknown>;
  error?: {
    resource?: {
      url?: string;
    };
    stack?: string;
  };
  service?: string;
  version?: string;
};

const MFE_BUNDLE_URL_PATTERN =
  /\/assets\/modules\/(preview|prod)\/([^/?#\s)]+)\/([^/?#\s)]+)\/bundle\.js(?:[?#][^\s)]*)?/iu;

function asNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function asNumberInRange(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value !== "string") {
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

function firstNonEmptyString(...values: unknown[]): string {
  for (const value of values) {
    const normalized = asNonEmptyString(value);
    if (normalized) {
      return normalized;
    }
  }
  return "";
}

function normalizeTelemetryVersion(value: unknown): string {
  return asNonEmptyString(value).replace(/_/gu, ".");
}

function telemetryVersionMajor(value: unknown): string {
  const version = normalizeTelemetryVersion(value);
  return version ? version.split(".")[0] ?? "" : "";
}

function telemetryVersionPart(value: unknown, index: number): string {
  const version = normalizeTelemetryVersion(value);
  return version ? version.split(".")[index] ?? "" : "";
}

function matchUserAgentVersion(userAgent: string, pattern: RegExp): string {
  return normalizeTelemetryVersion(pattern.exec(userAgent)?.[1]);
}

function parseBrowserFromUserAgent(userAgent: string): {
  browserName?: string;
  browserVersion?: string;
  browserVersionMajor?: string;
  browserVersionMinor?: string;
  browserVersionPatch?: string;
} {
  const browserChecks: Array<[string, RegExp]> = [
    ["Microsoft Edge", /\bEdgA?\/([0-9._]+)/iu],
    ["Opera", /\b(?:OPR|Opera)\/([0-9._]+)/iu],
    ["Samsung Internet", /\bSamsungBrowser\/([0-9._]+)/iu],
    ["Chrome", /\b(?:Chrome|CriOS|HeadlessChrome)\/([0-9._]+)/iu],
    ["Firefox", /\b(?:Firefox|FxiOS)\/([0-9._]+)/iu],
    ["Safari", /\bVersion\/([0-9._]+).*?\bSafari\//iu],
    ["Internet Explorer", /\b(?:MSIE\s|rv:)([0-9._]+)/iu],
  ];

  for (const [browserName, pattern] of browserChecks) {
    const browserVersion = matchUserAgentVersion(userAgent, pattern);
    if (browserVersion) {
      return {
        browserName,
        browserVersion,
        browserVersionMajor: telemetryVersionMajor(browserVersion),
        browserVersionMinor: telemetryVersionPart(browserVersion, 1),
        browserVersionPatch: telemetryVersionPart(browserVersion, 2),
      };
    }
  }

  if (/\b(bot|crawler|spider|crawling|facebookexternalhit|slurp)\b/iu.test(userAgent)) {
    return { browserName: "Bot" };
  }
  return {};
}

function parseOsFromUserAgent(userAgent: string): {
  osName?: string;
  osVersion?: string;
  osVersionMajor?: string;
  osVersionMinor?: string;
  osVersionPatch?: string;
} {
  const osChecks: Array<[string, RegExp]> = [
    ["iOS", /\b(?:iPhone OS|CPU OS)\s([0-9_]+)/iu],
    ["Android", /\bAndroid\s([0-9.]+)/iu],
    ["Chrome OS", /\bCrOS\s+[^\s]+\s+([0-9.]+)/iu],
    ["macOS", /\bMac OS X\s([0-9_]+)/iu],
    ["Windows", /\bWindows NT\s([0-9.]+)/iu],
  ];

  for (const [osName, pattern] of osChecks) {
    const osVersion = matchUserAgentVersion(userAgent, pattern);
    if (osVersion) {
      return {
        osName,
        osVersion,
        osVersionMajor: telemetryVersionMajor(osVersion),
        osVersionMinor: telemetryVersionPart(osVersion, 1),
        osVersionPatch: telemetryVersionPart(osVersion, 2),
      };
    }
  }

  if (/\bLinux\b/iu.test(userAgent)) {
    return { osName: "Linux" };
  }
  return {};
}

function parseDeviceTypeFromUserAgent(userAgent: string): string {
  if (/\b(bot|crawler|spider|crawling|facebookexternalhit|slurp)\b/iu.test(userAgent)) {
    return "bot";
  }
  if (/\b(iPad|Tablet)\b/iu.test(userAgent) || (/\bAndroid\b/iu.test(userAgent) && !/\bMobile\b/iu.test(userAgent))) {
    return "tablet";
  }
  if (/\b(Mobile|iPhone|iPod|Android)\b/iu.test(userAgent)) {
    return "mobile";
  }
  return "desktop";
}

function decodeUrlPathSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function findMfeBundleContext(value: unknown):
  | { channel: string; moduleKey: string; moduleVersion: string }
  | null {
  const source = asNonEmptyString(value);
  if (!source) {
    return null;
  }

  const match = MFE_BUNDLE_URL_PATTERN.exec(source);
  if (!match) {
    return null;
  }

  return {
    channel: match[1] === "prod" ? "prod" : "preview",
    moduleKey: decodeUrlPathSegment(match[2]),
    moduleVersion: decodeUrlPathSegment(match[3]),
  };
}

function readMfeBuildInfo(moduleKey: string): SuncoastMfeBuildInfo | null {
  if (typeof window === "undefined" || !moduleKey) {
    return null;
  }

  const lookup = (window as WindowWithOpenObserve).__SUNCOAST_GET_MFE_BUILD_INFO__;
  if (typeof lookup !== "function") {
    return null;
  }

  try {
    const match = lookup(moduleKey);
    const record = asRecord(match);
    if (!record || !asNonEmptyString(record.moduleKey)) {
      return null;
    }
    return record as SuncoastMfeBuildInfo;
  } catch {
    return null;
  }
}

function buildMfeTelemetryContext(context: Record<string, unknown>): Record<string, unknown> {
  const moduleKey = firstNonEmptyString(
    context.moduleKey,
    context.module_key,
    context.mfeModuleKey,
    context.mfe_module_key,
    context.service,
  );
  const buildInfo = moduleKey ? readMfeBuildInfo(moduleKey) : null;
  const moduleVersion = firstNonEmptyString(
    context.moduleVersion,
    context.module_version,
    context.mfeModuleVersion,
    context.mfe_module_version,
    buildInfo?.moduleVersion,
  );
  const buildVersion = firstNonEmptyString(
    context.buildVersion,
    context.build_version,
    context.mfeBuildVersion,
    context.mfe_build_version,
    buildInfo?.buildVersion,
    moduleVersion,
  );

  return {
    ...context,
    ...(moduleKey ? { mfe_module_key: moduleKey, mfe_openobserve_service: moduleKey } : {}),
    ...(moduleVersion ? { mfe_module_version: moduleVersion } : {}),
    ...(buildVersion ? { mfe_build_version: buildVersion, mfe_openobserve_version: buildVersion } : {}),
    ...(buildInfo?.buildCommit ? { mfe_build_commit: buildInfo.buildCommit } : {}),
    ...(buildInfo?.buildTimestamp ? { mfe_build_timestamp: buildInfo.buildTimestamp } : {}),
    ...(buildInfo?.buildMode ? { mfe_build_mode: buildInfo.buildMode } : {}),
  };
}

function applyMfeSourceMapContext(event: RumEvent): void {
  if (event.type !== "error") {
    return;
  }

  const mutable = event as MutableRumErrorEvent;
  const eventContext = asRecord(mutable.context);
  const stackContext =
    findMfeBundleContext(mutable.error?.stack) ??
    findMfeBundleContext(mutable.error?.resource?.url);

  const moduleKey = firstNonEmptyString(
    eventContext.mfe_openobserve_service,
    eventContext.mfe_module_key,
    eventContext.moduleKey,
    stackContext?.moduleKey,
  );
  const buildInfo = moduleKey ? readMfeBuildInfo(moduleKey) : null;
  const version = firstNonEmptyString(
    eventContext.mfe_openobserve_version,
    eventContext.mfe_build_version,
    buildInfo?.buildVersion,
    stackContext?.moduleVersion,
    eventContext.mfe_module_version,
  );

  if (!moduleKey || !version) {
    return;
  }

  mutable.service = moduleKey;
  mutable.version = version;
  mutable.context = {
    ...eventContext,
    mfe_module_key: moduleKey,
    mfe_openobserve_service: moduleKey,
    mfe_openobserve_version: version,
    ...(buildInfo?.moduleVersion ? { mfe_module_version: buildInfo.moduleVersion } : {}),
    ...(buildInfo?.buildCommit ? { mfe_build_commit: buildInfo.buildCommit } : {}),
    ...(buildInfo?.buildTimestamp ? { mfe_build_timestamp: buildInfo.buildTimestamp } : {}),
    ...(buildInfo?.buildMode ? { mfe_build_mode: buildInfo.buildMode } : {}),
    ...(stackContext?.channel ? { mfe_registry_channel: stackContext.channel } : {}),
    ...(stackContext?.moduleVersion ? { mfe_registry_version: stackContext.moduleVersion } : {}),
  };
}

function createBeforeSend(configuredBeforeSend: unknown): RumBeforeSend {
  const delegatedBeforeSend =
    typeof configuredBeforeSend === "function" ? (configuredBeforeSend as RumBeforeSend) : null;

  return (event: RumEvent, context: RumEventDomainContext): boolean => {
    applyBrowserSessionContext(event);
    applyMfeSourceMapContext(event);
    return delegatedBeforeSend ? delegatedBeforeSend(event, context) !== false : true;
  };
}

function installMfeErrorReporter(): () => void {
  const openObserveWindow = window as WindowWithOpenObserve;
  const reportMfeError = (error: unknown, context: Record<string, unknown> = {}) => {
    const telemetryContext = buildMfeTelemetryContext(asRecord(context));
    try {
      openobserveRum.addError(error, telemetryContext);
    } catch {
      log.warn("mfe_error_report_failed", {
        moduleKey: telemetryContext.mfe_module_key,
        version: telemetryContext.mfe_openobserve_version,
      });
    }
  };

  openObserveWindow.__SUNCOAST_REPORT_MFE_ERROR__ = reportMfeError;
  return () => {
    if (openObserveWindow.__SUNCOAST_REPORT_MFE_ERROR__ === reportMfeError) {
      delete openObserveWindow.__SUNCOAST_REPORT_MFE_ERROR__;
    }
  };
}

function sanitizeSdkConfig(config: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (!key || key.startsWith("__")) {
      continue;
    }
    if (
      key === "endpoint" ||
      key === "ingestUrl" ||
      key === "ingest_url" ||
      key === "endpointUrl" ||
      key === "url" ||
      key === "logsEndpoint" ||
      key === "logsIngestUrl" ||
      key === "logs_ingest_url" ||
      key === "logsEndpointUrl" ||
      key === "logsUrl" ||
      key === "logsScriptUrl" ||
      key === "browserLogsScriptUrl" ||
      key === "openObserveLogsScriptUrl"
    ) {
      continue;
    }
    if (value === undefined || value === null) {
      continue;
    }
    result[key] = value;
  }
  return result;
}

function buildOpenObserveProxy(
  rumEndpoint: string,
  logsEndpoint: string,
  site: string,
): (options: OpenObserveProxyOptions) => string {
  return ({ path = "", parameters = "" }: OpenObserveProxyOptions): string => {
    const targetPath = path.trim();
    const target = parameters ? `${targetPath}?${parameters}` : targetPath;
    const localEndpoint = /\/logs(?:$|[/?#])/.test(targetPath) ? logsEndpoint : rumEndpoint;
    const separator = localEndpoint.includes("?") ? "&" : "?";
    const siteQuery = site ? `&o2site=${encodeURIComponent(site)}` : "";
    return `${localEndpoint}${separator}o2forward=${encodeURIComponent(target)}${siteQuery}`;
  };
}

function buildRumConfig(
  config: Record<string, unknown>,
  rumEndpoint: string,
  logsEndpoint: string,
): RumInitConfiguration | null {
  const sanitized = sanitizeSdkConfig(config);
  const clientToken = asNonEmptyString(sanitized.clientToken);
  const applicationId = asNonEmptyString(sanitized.applicationId);
  const site = asNonEmptyString(sanitized.site);
  if (!clientToken || !applicationId || !site) {
    return null;
  }

  return {
    ...sanitized,
    applicationId,
    beforeSend: createBeforeSend(sanitized.beforeSend),
    clientToken,
    site,
    proxy: buildOpenObserveProxy(rumEndpoint, logsEndpoint, site),
    trackResources: asBoolean(sanitized.trackResources, true),
    trackLongTasks: asBoolean(sanitized.trackLongTasks, true),
    trackUserInteractions: asBoolean(sanitized.trackUserInteractions, true),
    sessionSampleRate: asNumberInRange(sanitized.sessionSampleRate, 100, 0, 100),
    sessionReplaySampleRate: asNumberInRange(sanitized.sessionReplaySampleRate, 100, 0, 100),
    defaultPrivacyLevel: asNonEmptyString(sanitized.defaultPrivacyLevel) || "allow",
    silentMultipleInit: true,
  } as RumInitConfiguration;
}

function buildLogsConfig(
  config: Record<string, unknown>,
  rumEndpoint: string,
  logsEndpoint: string,
): LogsInitConfiguration | null {
  const sanitized = sanitizeSdkConfig(config);
  const clientToken = asNonEmptyString(sanitized.clientToken);
  const site = asNonEmptyString(sanitized.site);
  if (!clientToken || !site) {
    return null;
  }

  return {
    ...sanitized,
    clientToken,
    site,
    proxy: buildOpenObserveProxy(rumEndpoint, logsEndpoint, site),
    forwardErrorsToLogs: asBoolean(sanitized.forwardErrorsToLogs, true),
    sessionSampleRate: asNumberInRange(sanitized.sessionSampleRate, 100, 0, 100),
    silentMultipleInit: true,
  } as LogsInitConfiguration;
}

function userFromProfile(profile: AuthProfile | null | undefined): OpenObserveUser | null {
  if (!profile) {
    return null;
  }
  const id =
    asNonEmptyString(profile.sub) ||
    asNonEmptyString(profile.email) ||
    asNonEmptyString(profile.preferredUsername);
  if (!id) {
    return null;
  }

  const user: OpenObserveUser = { id };
  const name = asNonEmptyString(profile.name) || asNonEmptyString(profile.preferredUsername);
  const email = asNonEmptyString(profile.email);
  if (name) {
    user.name = name;
  }
  if (email) {
    user.email = email;
  }
  return user;
}

function applyUserContext(state: AuthState): void {
  const user = state.isAuthenticated ? userFromProfile(state.profile) : null;
  try {
    if (user) {
      openobserveRum.setUser(user);
      openobserveLogs.setUser(user);
      return;
    }
    openobserveRum.clearUser();
    openobserveLogs.clearUser();
  } catch {
    log.warn("user_context_update_failed");
  }
}

function setContextString(context: Context, key: string, value: unknown): void {
  const normalized = asNonEmptyString(value);
  if (normalized) {
    context[key] = normalized;
  }
}

function setContextBoolean(context: Context, key: string, value: unknown): void {
  if (value === "true" || value === true) {
    context[key] = true;
  } else if (value === "false" || value === false) {
    context[key] = false;
  }
}

function buildBrowserSessionContext(): Context {
  const context: Context = {};
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return context;
  }

  const userAgent = asNonEmptyString(navigator.userAgent);
  if (!userAgent) {
    return context;
  }

  const browser = parseBrowserFromUserAgent(userAgent);
  const os = parseOsFromUserAgent(userAgent);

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
  const deviceType = parseDeviceTypeFromUserAgent(userAgent);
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

function applyBrowserSessionContext(event: RumEvent): void {
  const browserContext = buildBrowserSessionContext();
  if (Object.keys(browserContext).length === 0) {
    return;
  }
  const mutable = event as RumEvent & { context?: Record<string, unknown> };
  mutable.context = {
    ...browserContext,
    ...asRecord(mutable.context),
  };
}

function buildGlobalContext(config: Record<string, unknown>): Context {
  const root = typeof document !== "undefined" ? document.getElementById("cms-root") : null;
  const dataset = root?.dataset;
  const context: Context = {};

  setContextString(context, "rum_application_id", config.applicationId);
  setContextString(context, "rum_service", config.service);
  setContextString(context, "rum_env", config.env);
  setContextString(context, "rum_version", config.version);
  setContextString(context, "site_tag", dataset?.siteTag);
  setContextString(context, "content_source", dataset?.source);
  setContextString(context, "content_cache_state", dataset?.cacheState);
  setContextString(context, "cms_slug", dataset?.cmsSlug);
  setContextString(context, "cms_language", dataset?.cmsLanguage);
  setContextString(context, "cms_resolved_language", dataset?.cmsResolvedLanguage);
  setContextBoolean(context, "cms_language_fallback_used", dataset?.cmsLanguageFallbackUsed);
  setContextString(context, "release_channel", dataset?.releaseChannel);
  setContextString(context, "content_hash", dataset?.contentHash);
  setContextString(context, "layout_chrome", dataset?.layoutChrome);
  setContextString(context, "shell_build_stamp", dataset?.shellBuildStamp);
  setContextString(context, "shell_build_version", dataset?.shellBuildVersion);
  setContextString(context, "shell_build_commit", dataset?.shellBuildCommit);
  setContextString(context, "shell_build_timestamp", dataset?.shellBuildTimestamp);
  setContextBoolean(context, "auth_enabled", dataset?.authEnabled);
  setContextBoolean(context, "force_login_for_page_access", dataset?.forceLoginForPageAccess);
  Object.assign(context, buildBrowserSessionContext());

  return context;
}

function applyGlobalContext(config: Record<string, unknown>): void {
  const context = buildGlobalContext(config);
  const entries = Object.entries(context) as Array<[string, ContextValue]>;
  if (entries.length === 0) {
    return;
  }

  const apis: OpenObserveContextApi[] = [openobserveRum, openobserveLogs];
  for (const api of apis) {
    try {
      if (typeof api.setGlobalContextProperty === "function") {
        for (const [key, value] of entries) {
          api.setGlobalContextProperty(key, value);
        }
      } else if (typeof api.setGlobalContext === "function") {
        const current = typeof api.getGlobalContext === "function" ? api.getGlobalContext() : {};
        api.setGlobalContext({ ...current, ...context });
      }
    } catch {
      log.warn("global_context_update_failed");
    }
  }
}

export default function OpenObserveTelemetry({
  authConfig,
  config,
  logsEndpoint,
  rumEndpoint,
}: OpenObserveTelemetryProps) {
  const configKey = useMemo(
    () => JSON.stringify({ config, logsEndpoint, rumEndpoint }),
    [config, logsEndpoint, rumEndpoint],
  );

  useEffect(() => {
    const rumConfig = buildRumConfig(config, rumEndpoint, logsEndpoint);
    const logsConfig = buildLogsConfig(config, rumEndpoint, logsEndpoint);
    if (!rumConfig || !logsConfig) {
      log.warn("sdk_init_skipped_missing_config", {
        hasRumConfig: Boolean(rumConfig),
        hasLogsConfig: Boolean(logsConfig),
      });
      return undefined;
    }

    try {
      const openObserveWindow = window as WindowWithOpenObserve;
      openObserveWindow.openobserveRum = openobserveRum;
      openObserveWindow.OO_RUM = openobserveRum;
      openObserveWindow.openobserveLogs = openobserveLogs;
      openObserveWindow.OO_LOGS = openobserveLogs;
      openobserveRum.init(rumConfig);
      openobserveLogs.init(logsConfig);
      applyGlobalContext(config);
      const uninstallMfeErrorReporter = installMfeErrorReporter();
      openobserveRum.startSessionReplayRecording();
      log.info("sdk_initialized");
      const auth = ensureSuncoastAuth(authConfig);
      applyUserContext(auth.getState());
      const unsubscribeAuth = auth.subscribe((state) => {
        applyUserContext(state);
      });
      return () => {
        unsubscribeAuth();
        uninstallMfeErrorReporter();
      };
    } catch {
      log.warn("sdk_init_failed");
    }

    return undefined;
  }, [authConfig, config, configKey, logsEndpoint, rumEndpoint]);

  return null;
}
