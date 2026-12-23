import { NextRequest, NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createServerLogger } from "@lib/cms/logging";

type LogLevel = "debug" | "info" | "warn" | "error";
type OpenObserveIngestKind = "rum" | "log";
type OpenObserveForwardTrackType = "rum" | "logs" | "replay" | "profile";
type OpenObserveForwardTarget = {
  pathname: string;
  search: string;
  trackType: OpenObserveForwardTrackType;
  usesServerReplayToken?: boolean;
};
type ProxyBody = string | Uint8Array;
type CloudflareGeoMetadata = {
  city?: unknown;
  continent?: unknown;
  country?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  metroCode?: unknown;
  postalCode?: unknown;
  region?: unknown;
  regionCode?: unknown;
  timezone?: unknown;
};
type RequestWithCloudflareGeo = NextRequest & {
  cf?: CloudflareGeoMetadata;
};
type CloudflareRuntimeContext = {
  cf?: unknown;
};
type OpenObserveGeoContext = {
  city?: string;
  continent?: string;
  country?: string;
  countryIsoCode?: string;
  latitude?: string;
  longitude?: string;
  metroCode?: string;
  postalCode?: string;
  region?: string;
  regionCode?: string;
  timezone?: string;
};
type OpenObserveClientContext = {
  browserName?: string;
  browserVersion?: string;
  browserVersionMajor?: string;
  browserVersionMinor?: string;
  browserVersionPatch?: string;
  deviceType?: string;
  ip?: string;
  ipSource?: string;
  osName?: string;
  osVersion?: string;
  osVersionMajor?: string;
  osVersionMinor?: string;
  osVersionPatch?: string;
};
type OpenObserveRequestContext = {
  client?: OpenObserveClientContext | null;
  geo?: OpenObserveGeoContext | null;
};
type BrowserClientLogEvent = {
  timestamp: string;
  channel?: string;
  level: LogLevel;
  scope: string;
  event: string;
  details?: Record<string, unknown>;
  context?: Record<string, unknown>;
};

type ForwardResult = {
  sent: boolean;
  status?: number;
  reason?: string;
};
type OpenObserveDirectSiteResolution = {
  url: URL | null;
  reason: string;
};

const DEFAULT_MAX_OPENOBSERVE_SDK_REQUEST_BYTES = 4 * 1024 * 1024;
const MAX_OPENOBSERVE_SDK_REQUEST_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_EVENTS = 120;
const DEFAULT_MAX_STRING_LENGTH = 320;
const DEFAULT_MAX_LOCATION_STRING_LENGTH = 120;
const MAX_SANITIZE_DEPTH = 4;
const MAX_SANITIZE_ARRAY_ITEMS = 30;
const MAX_SANITIZE_OBJECT_KEYS = 50;
const DEFAULT_OPENOBSERVE_PROXY_RUM_PATH = "/api/default/rum/_json";
const DEFAULT_OPENOBSERVE_PROXY_LOG_PATH = "/api/default/logs/_json";
const OPENOBSERVE_CLIENT_EVENT_PATH_BASE = "/api/log/events";
const DEFAULT_OPENOBSERVE_ORGANIZATION = "default";
const OPENOBSERVE_FORWARD_TRACK_TYPES = new Set<OpenObserveForwardTrackType>([
  "rum",
  "logs",
  "replay",
  "profile",
]);
const OPENOBSERVE_FORWARD_QUERY_PARAMS = new Set([
  "_o2.api",
  "_o2.retry_after",
  "_o2.retry_count",
  "application.id",
  "batch_time",
  "o2-api-key",
  "o2-evp-encoding",
  "o2-evp-origin",
  "o2-evp-origin-version",
  "o2-request-id",
  "o2source",
]);
const OPENOBSERVE_GEO_COUNTRY_CODE_DENYLIST = new Set(["T1", "XX"]);
const LEGACY_OPENOBSERVE_UPSTREAM_PATHS: Record<OpenObserveIngestKind, string[]> = {
  rum: [
    "/v1/rum",
    "/api/default/rum",
    "/api/default/v1/rum",
    "/v1/default/rum",
    "/rum/v1/default/rum",
  ],
  log: [
    "/v1/logs",
    "/api/default/logs",
    "/api/default/v1/logs",
    "/v1/default/logs",
    "/rum/v1/default/logs",
  ],
};
const RUM_PROXY_TIMESTAMP_HEADER = "x-rum-timestamp";
const RUM_PROXY_SIGNATURE_HEADER = "x-rum-signature";
const RUM_PROXY_ORIGIN_HEADER = "origin";
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};
const OPENOBSERVE_PROXY_DEBUG = /^(1|true)$/i.test(
  asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_PROXY_DEBUG),
);

const log = createServerLogger("client-log-events-api");

function asNonEmptyString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function hasMeaningfulValue(value: unknown): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === "string") {
    return Boolean(value.trim());
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    return Object.keys(value).length > 0;
  }
  return true;
}

function assignIfMissing(record: Record<string, unknown>, key: string, value: unknown): boolean {
  if (!hasMeaningfulValue(value) || hasMeaningfulValue(record[key])) {
    return false;
  }
  record[key] = value;
  return true;
}

function normalizeGeoString(value: unknown, max = DEFAULT_MAX_LOCATION_STRING_LENGTH): string {
  const normalized = asNonEmptyString(value);
  if (!normalized) {
    return "";
  }
  return truncateString(normalized, max);
}

function normalizeCountryIsoCode(value: unknown): string {
  const normalized = normalizeGeoString(value, 8).toUpperCase();
  if (!/^[A-Z]{2}$/.test(normalized) || OPENOBSERVE_GEO_COUNTRY_CODE_DENYLIST.has(normalized)) {
    return "";
  }
  return normalized;
}

function normalizeTelemetryHeaderValue(value: unknown, max = DEFAULT_MAX_STRING_LENGTH): string {
  const normalized = asNonEmptyString(value);
  if (!normalized || /^unknown$/i.test(normalized)) {
    return "";
  }
  return truncateString(normalized, max);
}

function normalizeClientIp(value: unknown): string {
  let normalized = normalizeTelemetryHeaderValue(value, 128);
  if (!normalized) {
    return "";
  }
  normalized = normalized.replace(/^"|"$/g, "").trim();
  if (!normalized || /^unknown$/i.test(normalized)) {
    return "";
  }
  if (normalized.startsWith("[") && normalized.includes("]")) {
    return normalized.slice(1, normalized.indexOf("]")).trim();
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/u.test(normalized)) {
    return normalized.replace(/:\d+$/u, "");
  }
  return normalized;
}

function firstForwardedFor(value: unknown): string {
  const headerValue = normalizeTelemetryHeaderValue(value, 512);
  if (!headerValue) {
    return "";
  }

  for (const part of headerValue.split(",")) {
    const match = /(?:^|;)\s*for=(?:"([^"]+)"|([^;]+))/iu.exec(part.trim());
    const candidate = normalizeClientIp(match?.[1] ?? match?.[2]);
    if (candidate) {
      return candidate;
    }
  }
  return "";
}

function firstForwardedListEntry(value: unknown): string {
  const headerValue = normalizeTelemetryHeaderValue(value, 512);
  if (!headerValue) {
    return "";
  }
  for (const part of headerValue.split(",")) {
    const candidate = normalizeClientIp(part);
    if (candidate) {
      return candidate;
    }
  }
  return "";
}

function readClientIpContext(request: NextRequest): Pick<OpenObserveClientContext, "ip" | "ipSource"> {
  const candidates: Array<[string, string, (value: unknown) => string]> = [
    ["cf-connecting-ip", "cf-connecting-ip", normalizeClientIp],
    ["true-client-ip", "true-client-ip", normalizeClientIp],
    ["x-real-ip", "x-real-ip", normalizeClientIp],
    ["x-forwarded-for", "x-forwarded-for", firstForwardedListEntry],
    ["forwarded", "forwarded", firstForwardedFor],
  ];

  for (const [headerName, source, read] of candidates) {
    const ip = read(request.headers.get(headerName));
    if (ip) {
      return {
        ip,
        ipSource: source,
      };
    }
  }
  return {};
}

function normalizeUserAgentVersion(value: unknown): string {
  return normalizeTelemetryHeaderValue(value, 80).replace(/_/gu, ".");
}

function versionMajor(value: unknown): string {
  const version = normalizeUserAgentVersion(value);
  if (!version) {
    return "";
  }
  return version.split(".")[0] ?? "";
}

function versionPart(value: unknown, index: number): string {
  const version = normalizeUserAgentVersion(value);
  if (!version) {
    return "";
  }
  return version.split(".")[index] ?? "";
}

function matchUserAgentVersion(userAgent: string, pattern: RegExp): string {
  return normalizeUserAgentVersion(pattern.exec(userAgent)?.[1]);
}

function parseBrowserFromUserAgent(userAgent: string): Pick<
  OpenObserveClientContext,
  | "browserName"
  | "browserVersion"
  | "browserVersionMajor"
  | "browserVersionMinor"
  | "browserVersionPatch"
> {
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
        browserVersionMajor: versionMajor(browserVersion),
        browserVersionMinor: versionPart(browserVersion, 1),
        browserVersionPatch: versionPart(browserVersion, 2),
      };
    }
  }

  if (/\b(bot|crawler|spider|crawling|facebookexternalhit|slurp)\b/iu.test(userAgent)) {
    return { browserName: "Bot" };
  }
  return {};
}

function parseOsFromUserAgent(userAgent: string): Pick<
  OpenObserveClientContext,
  "osName" | "osVersion" | "osVersionMajor" | "osVersionMinor" | "osVersionPatch"
> {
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
        osVersionMajor: versionMajor(osVersion),
        osVersionMinor: versionPart(osVersion, 1),
        osVersionPatch: versionPart(osVersion, 2),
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

function buildRequestClientContext(request: NextRequest): OpenObserveClientContext | null {
  const userAgent = normalizeTelemetryHeaderValue(request.headers.get("user-agent"), 512);
  const ipContext = readClientIpContext(request);
  const clientContext: OpenObserveClientContext = {
    ...ipContext,
    ...(userAgent
      ? {
          ...parseBrowserFromUserAgent(userAgent),
          ...parseOsFromUserAgent(userAgent),
          deviceType: parseDeviceTypeFromUserAgent(userAgent),
        }
      : {}),
  };

  return Object.keys(clientContext).length > 0 ? clientContext : null;
}

function readFirstHeader(request: NextRequest, names: string[]): string {
  for (const name of names) {
    const value = normalizeGeoString(request.headers.get(name));
    if (value) {
      return value;
    }
  }
  return "";
}

let countryDisplayNames: Intl.DisplayNames | null | undefined;

function getCountryDisplayNames(): Intl.DisplayNames | null {
  if (countryDisplayNames !== undefined) {
    return countryDisplayNames;
  }
  try {
    countryDisplayNames = new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    countryDisplayNames = null;
  }
  return countryDisplayNames;
}

function displayCountryName(countryIsoCode: string): string {
  if (!countryIsoCode) {
    return "";
  }
  try {
    return normalizeGeoString(getCountryDisplayNames()?.of(countryIsoCode)) || countryIsoCode;
  } catch {
    return countryIsoCode;
  }
}

function asCloudflareGeoMetadata(value: unknown): CloudflareGeoMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as CloudflareGeoMetadata;
}

function readCloudflareContextGeoMetadata(): CloudflareGeoMetadata {
  try {
    return asCloudflareGeoMetadata((getCloudflareContext() as CloudflareRuntimeContext).cf);
  } catch {
    return {};
  }
}

function readRequestCloudflareGeoMetadata(request: NextRequest): CloudflareGeoMetadata {
  return {
    ...asCloudflareGeoMetadata((request as RequestWithCloudflareGeo).cf),
    ...readCloudflareContextGeoMetadata(),
  };
}

function buildRequestGeoContext(request: NextRequest): OpenObserveGeoContext | null {
  const cf = readRequestCloudflareGeoMetadata(request);
  const countryIsoCode =
    normalizeCountryIsoCode(cf.country) || normalizeCountryIsoCode(request.headers.get("cf-ipcountry"));
  const city =
    normalizeGeoString(cf.city) ||
    readFirstHeader(request, ["cf-ipcity", "x-vercel-ip-city", "x-geo-city"]);
  const latitude =
    normalizeGeoString(cf.latitude) ||
    readFirstHeader(request, ["x-vercel-ip-latitude", "x-geo-latitude"]);
  const longitude =
    normalizeGeoString(cf.longitude) ||
    readFirstHeader(request, ["x-vercel-ip-longitude", "x-geo-longitude"]);
  const region =
    normalizeGeoString(cf.region) ||
    readFirstHeader(request, ["cf-region", "x-vercel-ip-country-region", "x-geo-region"]);
  const regionCode =
    normalizeGeoString(cf.regionCode) ||
    readFirstHeader(request, ["cf-region-code", "x-vercel-ip-country-region", "x-geo-region-code"]);
  const continent =
    normalizeGeoString(cf.continent) ||
    readFirstHeader(request, ["cf-ipcontinent", "x-vercel-ip-continent", "x-geo-continent"]);
  const timezone =
    normalizeGeoString(cf.timezone) ||
    readFirstHeader(request, ["cf-timezone", "x-vercel-ip-timezone", "x-geo-timezone"]);
  const metroCode =
    normalizeGeoString(cf.metroCode) ||
    readFirstHeader(request, ["cf-metro-code", "x-vercel-ip-metro-code"]);
  const postalCode =
    normalizeGeoString(cf.postalCode) ||
    readFirstHeader(request, ["x-vercel-ip-postal-code", "x-geo-postal-code"]);

  const geoContext: OpenObserveGeoContext = {
    ...(city ? { city } : {}),
    ...(continent ? { continent } : {}),
    ...(countryIsoCode
      ? {
          country: displayCountryName(countryIsoCode),
          countryIsoCode,
        }
      : {}),
    ...(latitude ? { latitude } : {}),
    ...(longitude ? { longitude } : {}),
    ...(metroCode ? { metroCode } : {}),
    ...(postalCode ? { postalCode } : {}),
    ...(region ? { region } : {}),
    ...(regionCode ? { regionCode } : {}),
    ...(timezone ? { timezone } : {}),
  };

  return Object.keys(geoContext).length > 0 ? geoContext : null;
}

function buildLocationPayload(geoContext: OpenObserveGeoContext): Record<string, unknown> {
  return {
    ...(geoContext.city ? { city: geoContext.city } : {}),
    ...(geoContext.region ? { region: geoContext.region } : {}),
    ...(geoContext.regionCode ? { region_code: geoContext.regionCode } : {}),
    ...(geoContext.country ? { country: geoContext.country } : {}),
    ...(geoContext.countryIsoCode ? { country_iso_code: geoContext.countryIsoCode } : {}),
    ...(geoContext.continent ? { continent: geoContext.continent } : {}),
    ...(geoContext.latitude ? { latitude: geoContext.latitude } : {}),
    ...(geoContext.longitude ? { longitude: geoContext.longitude } : {}),
    ...(geoContext.metroCode ? { metro_code: geoContext.metroCode } : {}),
    ...(geoContext.postalCode ? { postal_code: geoContext.postalCode } : {}),
    ...(geoContext.timezone ? { timezone: geoContext.timezone } : {}),
  };
}

function mergeLocationPayload(
  existingLocation: unknown,
  locationPayload: Record<string, unknown>,
): { location: Record<string, unknown>; changed: boolean } {
  const location =
    existingLocation && typeof existingLocation === "object" && !Array.isArray(existingLocation)
      ? { ...(existingLocation as Record<string, unknown>) }
      : {};
  let changed = false;

  for (const [key, value] of Object.entries(locationPayload)) {
    changed = assignIfMissing(location, key, value) || changed;
  }
  return {
    location,
    changed: changed || !hasMeaningfulValue(existingLocation),
  };
}

function mergeRecordPayload(
  existingValue: unknown,
  payload: Record<string, unknown>,
): { record: Record<string, unknown>; changed: boolean } {
  const record =
    existingValue && typeof existingValue === "object" && !Array.isArray(existingValue)
      ? { ...(existingValue as Record<string, unknown>) }
      : {};
  let changed = false;

  for (const [key, value] of Object.entries(payload)) {
    changed = assignIfMissing(record, key, value) || changed;
  }
  return {
    record,
    changed: changed || (!hasMeaningfulValue(existingValue) && Object.keys(record).length > 0),
  };
}

function assignMergedRecordPayload(
  target: Record<string, unknown>,
  key: string,
  payload: Record<string, unknown>,
): boolean {
  if (Object.keys(payload).length === 0) {
    return false;
  }
  const merged = mergeRecordPayload(target[key], payload);
  if (!merged.changed) {
    return false;
  }
  target[key] = merged.record;
  return true;
}

function clientFlatPayload(clientContext: OpenObserveClientContext): Record<string, unknown> {
  return {
    ...(clientContext.ip
      ? {
          ip: clientContext.ip,
          client_ip: clientContext.ip,
          http_client_ip: clientContext.ip,
          network_client_ip: clientContext.ip,
        }
      : {}),
    ...(clientContext.ipSource ? { client_ip_source: clientContext.ipSource } : {}),
    ...(clientContext.browserName ? { browser_name: clientContext.browserName } : {}),
    ...(clientContext.browserVersion ? { browser_version: clientContext.browserVersion } : {}),
    ...(clientContext.browserVersionMajor
      ? { browser_version_major: clientContext.browserVersionMajor }
      : {}),
    ...(clientContext.browserVersionMinor
      ? { browser_version_minor: clientContext.browserVersionMinor }
      : {}),
    ...(clientContext.browserVersionPatch
      ? { browser_version_patch: clientContext.browserVersionPatch }
      : {}),
    ...(clientContext.osName ? { os_name: clientContext.osName } : {}),
    ...(clientContext.osVersion ? { os_version: clientContext.osVersion } : {}),
    ...(clientContext.osVersionMajor ? { os_version_major: clientContext.osVersionMajor } : {}),
    ...(clientContext.osVersionMinor ? { os_version_minor: clientContext.osVersionMinor } : {}),
    ...(clientContext.osVersionPatch ? { os_version_patch: clientContext.osVersionPatch } : {}),
    ...(clientContext.deviceType ? { device_type: clientContext.deviceType } : {}),
    ...(clientContext.browserName
      ? { user_agent_user_agent_family: clientContext.browserName }
      : {}),
    ...(clientContext.browserVersionMajor
      ? { user_agent_user_agent_major: clientContext.browserVersionMajor }
      : {}),
    ...(clientContext.browserVersionMinor
      ? { user_agent_user_agent_minor: clientContext.browserVersionMinor }
      : {}),
    ...(clientContext.browserVersionPatch
      ? { user_agent_user_agent_patch: clientContext.browserVersionPatch }
      : {}),
    ...(clientContext.osName ? { user_agent_os_family: clientContext.osName } : {}),
    ...(clientContext.osVersionMajor ? { user_agent_os_major: clientContext.osVersionMajor } : {}),
    ...(clientContext.osVersionMinor ? { user_agent_os_minor: clientContext.osVersionMinor } : {}),
    ...(clientContext.osVersionPatch ? { user_agent_os_patch: clientContext.osVersionPatch } : {}),
    ...(clientContext.deviceType ? { user_agent_device_family: clientContext.deviceType } : {}),
  };
}

function clientUserPayload(clientContext: OpenObserveClientContext): Record<string, unknown> {
  return {
    ...(clientContext.ip ? { ip: clientContext.ip } : {}),
  };
}

function clientBrowserPayload(clientContext: OpenObserveClientContext): Record<string, unknown> {
  return {
    ...(clientContext.browserName ? { name: clientContext.browserName } : {}),
    ...(clientContext.browserVersion ? { version: clientContext.browserVersion } : {}),
    ...(clientContext.browserVersionMajor ? { version_major: clientContext.browserVersionMajor } : {}),
    ...(clientContext.browserVersionMinor ? { version_minor: clientContext.browserVersionMinor } : {}),
    ...(clientContext.browserVersionPatch ? { version_patch: clientContext.browserVersionPatch } : {}),
  };
}

function clientOsPayload(clientContext: OpenObserveClientContext): Record<string, unknown> {
  return {
    ...(clientContext.osName ? { name: clientContext.osName } : {}),
    ...(clientContext.osVersion ? { version: clientContext.osVersion } : {}),
    ...(clientContext.osVersionMajor ? { version_major: clientContext.osVersionMajor } : {}),
    ...(clientContext.osVersionMinor ? { version_minor: clientContext.osVersionMinor } : {}),
    ...(clientContext.osVersionPatch ? { version_patch: clientContext.osVersionPatch } : {}),
  };
}

function clientDevicePayload(clientContext: OpenObserveClientContext): Record<string, unknown> {
  return {
    ...(clientContext.deviceType ? { type: clientContext.deviceType } : {}),
  };
}

function enrichOpenObserveEventRecord(
  record: Record<string, unknown>,
  requestContext: OpenObserveRequestContext,
): { record: Record<string, unknown>; changed: boolean } {
  const enriched = { ...record };
  let changed = false;
  const geoContext = requestContext.geo;

  if (geoContext) {
    changed =
      assignIfMissing(enriched, "geo_info_city", geoContext.city) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_country", geoContext.country ?? geoContext.countryIsoCode) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_country_iso_code", geoContext.countryIsoCode) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_latitude", geoContext.latitude) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_longitude", geoContext.longitude) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_region", geoContext.region) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_region_code", geoContext.regionCode) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_postal_code", geoContext.postalCode) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_location_time_zone", geoContext.timezone) ||
      changed;
    changed =
      assignIfMissing(enriched, "geo_info_location_metro_code", geoContext.metroCode) ||
      changed;

    const locationPayload = buildLocationPayload(geoContext);
    if (Object.keys(locationPayload).length > 0) {
      const mergedLocation = mergeLocationPayload(enriched.location, locationPayload);
      if (mergedLocation.changed && Object.keys(mergedLocation.location).length > 0) {
        enriched.location = mergedLocation.location;
        changed = true;
      }
    }
  }

  const clientContext = requestContext.client;
  if (clientContext) {
    for (const [key, value] of Object.entries(clientFlatPayload(clientContext))) {
      changed = assignIfMissing(enriched, key, value) || changed;
    }
    changed = assignMergedRecordPayload(enriched, "context", clientFlatPayload(clientContext)) || changed;
    changed = assignMergedRecordPayload(enriched, "usr", clientUserPayload(clientContext)) || changed;
    changed = assignMergedRecordPayload(enriched, "browser", clientBrowserPayload(clientContext)) || changed;
    changed = assignMergedRecordPayload(enriched, "os", clientOsPayload(clientContext)) || changed;
    changed = assignMergedRecordPayload(enriched, "device", clientDevicePayload(clientContext)) || changed;
  }

  return {
    record: changed ? enriched : record,
    changed,
  };
}

function buildOpenObserveRequestContext(request: NextRequest): OpenObserveRequestContext | null {
  const requestContext: OpenObserveRequestContext = {
    client: buildRequestClientContext(request),
    geo: buildRequestGeoContext(request),
  };

  return requestContext.client || requestContext.geo ? requestContext : null;
}

function enrichOpenObserveJsonValue(
  value: unknown,
  requestContext: OpenObserveRequestContext,
): { value: unknown; changed: boolean } {
  if (Array.isArray(value)) {
    let changed = false;
    const enrichedItems = value.map((entry) => {
      const result = enrichOpenObserveJsonValue(entry, requestContext);
      changed = result.changed || changed;
      return result.value;
    });
    return {
      value: changed ? enrichedItems : value,
      changed,
    };
  }

  if (!value || typeof value !== "object") {
    return {
      value,
      changed: false,
    };
  }

  const record = value as Record<string, unknown>;
  const enrichedRecord = enrichOpenObserveEventRecord(record, requestContext);
  let changed = enrichedRecord.changed;
  const output = changed ? { ...enrichedRecord.record } : { ...record };

  for (const key of ["events", "logs", "records"]) {
    const nestedValue = record[key];
    if (!Array.isArray(nestedValue)) {
      continue;
    }
    const nestedResult = enrichOpenObserveJsonValue(nestedValue, requestContext);
    if (nestedResult.changed) {
      output[key] = nestedResult.value;
      changed = true;
    }
  }

  return {
    value: changed ? output : value,
    changed,
  };
}

function enrichOpenObserveJsonText(
  source: string,
  requestContext: OpenObserveRequestContext,
): string | null {
  const trimmedSource = source.trim();
  if (!trimmedSource) {
    return null;
  }

  if (trimmedSource.startsWith("{") || trimmedSource.startsWith("[")) {
    try {
      const parsed = JSON.parse(source);
      const enriched = enrichOpenObserveJsonValue(parsed, requestContext);
      return enriched.changed ? JSON.stringify(enriched.value) : null;
    } catch {
      // The browser SDK normally sends newline-delimited JSON, not one JSON document.
    }
  }

  const lines = source.split(/\r?\n/);
  if (lines.length <= 1) {
    return null;
  }

  let changed = false;
  const enrichedLines = lines.map((line) => {
    if (!line.trim()) {
      return line;
    }
    try {
      const parsed = JSON.parse(line);
      const enriched = enrichOpenObserveJsonValue(parsed, requestContext);
      if (!enriched.changed) {
        return line;
      }
      changed = true;
      return JSON.stringify(enriched.value);
    } catch {
      return line;
    }
  });

  return changed ? enrichedLines.join("\n") : null;
}

function shouldEnrichOpenObserveBody(
  kind: OpenObserveIngestKind,
  forwardTarget?: OpenObserveForwardTarget | null,
): boolean {
  if (!forwardTarget) {
    return true;
  }
  return (
    (kind === "rum" && forwardTarget.trackType === "rum") ||
    (kind === "log" && forwardTarget.trackType === "logs")
  );
}

function readForwardTargetEncoding(forwardTarget?: OpenObserveForwardTarget | null): string {
  if (!forwardTarget?.search) {
    return "";
  }
  try {
    return asNonEmptyString(new URLSearchParams(forwardTarget.search).get("o2-evp-encoding"));
  } catch {
    return "";
  }
}

function isEncodedOpenObserveBody(
  request: NextRequest,
  forwardTarget?: OpenObserveForwardTarget | null,
): boolean {
  const contentEncoding = asNonEmptyString(request.headers.get("content-encoding"));
  const eventPlatformEncoding = asNonEmptyString(request.nextUrl.searchParams.get("o2-evp-encoding"));
  return Boolean(contentEncoding || eventPlatformEncoding || readForwardTargetEncoding(forwardTarget));
}

function enrichOpenObserveBodyWithRequestContext(
  kind: OpenObserveIngestKind,
  request: NextRequest,
  rawBody: Uint8Array,
  forwardTarget?: OpenObserveForwardTarget | null,
): ProxyBody {
  if (
    !shouldEnrichOpenObserveBody(kind, forwardTarget) ||
    isEncodedOpenObserveBody(request, forwardTarget)
  ) {
    return rawBody;
  }

  const requestContext = buildOpenObserveRequestContext(request);
  if (!requestContext) {
    return rawBody;
  }

  const source = new TextDecoder().decode(rawBody);
  const enrichedSource = enrichOpenObserveJsonText(source, requestContext);
  return enrichedSource ?? rawBody;
}

function readPositiveInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

function truncateString(value: string, max = DEFAULT_MAX_STRING_LENGTH): string {
  if (value.length <= max) {
    return value;
  }
  return `${value.slice(0, max)}...[truncated:${value.length}]`;
}

function normalizePath(value: unknown): string {
  const normalized = asNonEmptyString(value);
  if (!normalized) {
    return "";
  }
  const compact = normalized.trim();
  if (!compact.startsWith("/")) {
    return `/${compact}`;
  }
  return compact.replace(/\/+$/, "").replace(/\/+\//g, "/");
}

function normalizePathWithoutJsonAlias(value: unknown): string {
  const normalized = normalizePath(value);
  if (!normalized) {
    return "";
  }
  if (!normalized.endsWith("/_json")) {
    return normalized;
  }
  return normalized.slice(0, -5);
}

function parseOpenObserveForwardPath(value: string): OpenObserveForwardTarget | null {
  const source = value.trim();
  if (!source || !source.startsWith("/") || source.startsWith("//")) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(source, "https://openobserve.local");
  } catch {
    return null;
  }

  const pathname = normalizePath(parsed.pathname);
  const match = pathname.match(/^\/rum\/v[0-9A-Za-z._-]+\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/);
  const trackType = match?.[2] ?? "";
  if (
    !match ||
    !OPENOBSERVE_FORWARD_TRACK_TYPES.has(trackType as OpenObserveForwardTrackType)
  ) {
    return null;
  }

  return {
    pathname,
    search: parsed.search,
    trackType: trackType as OpenObserveForwardTrackType,
  };
}

function resolveOpenObserveForwardTarget(request: NextRequest): OpenObserveForwardTarget | null {
  const forwardedPath = asNonEmptyString(request.nextUrl.searchParams.get("o2forward"));
  if (!forwardedPath) {
    return null;
  }
  const forwardTarget = parseOpenObserveForwardPath(forwardedPath);
  if (!forwardTarget) {
    return null;
  }
  return mergeOpenObserveForwardQueryParams(request, forwardTarget);
}

function mergeOpenObserveForwardQueryParams(
  request: NextRequest,
  forwardTarget: OpenObserveForwardTarget,
): OpenObserveForwardTarget {
  const params = new URLSearchParams(forwardTarget.search);
  let changed = false;

  for (const [key, value] of request.nextUrl.searchParams.entries()) {
    if (!OPENOBSERVE_FORWARD_QUERY_PARAMS.has(key) || params.has(key)) {
      continue;
    }
    params.append(key, value);
    changed = true;
  }

  const usesServerReplayToken =
    forwardTarget.pathname === `/rum/v1/${DEFAULT_OPENOBSERVE_ORGANIZATION}/replay` &&
    params.get("o2-evp-origin") === "suncoast-flutter" &&
    !params.has("o2-api-key") &&
    Boolean(OPENOBSERVE_REPLAY_CLIENT_TOKEN);
  if (usesServerReplayToken) {
    params.set("o2-api-key", OPENOBSERVE_REPLAY_CLIENT_TOKEN);
    return {
      ...forwardTarget,
      pathname: `/rum/v1/${OPENOBSERVE_REPLAY_ORGANIZATION}/replay`,
      search: `?${params.toString()}`,
      usesServerReplayToken,
    };
  }
  return changed ? { ...forwardTarget, search: `?${params.toString()}` } : forwardTarget;
}

function isLegacyPathMatch(
  path: string,
  expected: ReadonlyArray<string>,
): boolean {
  const normalized = normalizePath(path);
  const canonical = normalizePathWithoutJsonAlias(normalized);
  return expected.some((candidate) => candidate === normalized || candidate === canonical);
}

function isRumApiPath(path: string): boolean {
  return isLegacyPathMatch(path, [
    "/v1/rum",
    `${OPENOBSERVE_CLIENT_EVENT_PATH_BASE}/v1/rum`,
    ...LEGACY_OPENOBSERVE_UPSTREAM_PATHS.rum,
  ]);
}

function isLogApiPath(path: string): boolean {
  return isLegacyPathMatch(path, [
    "/v1/logs",
    `${OPENOBSERVE_CLIENT_EVENT_PATH_BASE}/v1/logs`,
    ...LEGACY_OPENOBSERVE_UPSTREAM_PATHS.log,
  ]);
}

function buildOpenObserveClientEndpointPathCandidates(suffix: "rum" | "logs"): string[] {
  return [`${OPENOBSERVE_CLIENT_EVENT_PATH_BASE}/v1/${suffix}`];
}

function resolveProxyPath(basePath: string, targetPath: string): string {
  const normalizedBase = normalizePath(basePath);
  const normalizedTarget = normalizePath(targetPath) || "/";

  if (!normalizedBase || normalizedBase === "/") {
    return normalizedTarget;
  }

  if (
    normalizedBase === normalizedTarget ||
    (normalizedBase.length > normalizedTarget.length &&
      normalizedBase.endsWith(normalizedTarget) &&
      normalizedBase.charAt(normalizedBase.length - normalizedTarget.length - 1) === "/")
  ) {
    return normalizedBase;
  }

  return `${normalizedBase}${normalizedTarget}`;
}

function stripPathSuffix(basePath: string, suffix: string): string {
  const normalizedBase = normalizePath(basePath) || "/";
  const normalizedSuffix = normalizePath(suffix);
  if (!normalizedSuffix || normalizedSuffix === "/") {
    return normalizedBase;
  }
  if (normalizedBase === normalizedSuffix) {
    return "/";
  }
  if (
    normalizedBase.length > normalizedSuffix.length &&
    normalizedBase.endsWith(normalizedSuffix) &&
    normalizedBase.charAt(normalizedBase.length - normalizedSuffix.length - 1) === "/"
  ) {
    const stripped = normalizedBase.slice(0, -normalizedSuffix.length);
    return stripped || "/";
  }
  return normalizedBase;
}

function dedupeStrings(values: Array<string | undefined>): string[] {
  const deduped = new Set<string>();
  for (const value of values) {
    const normalized = normalizePath(value);
    if (!normalized) {
      continue;
    }
    deduped.add(normalized);
  }
  return [...deduped];
}

function mapLegacyRumPathToModern(suffix: "rum" | "logs", legacyPath: string): string[] {
  const normalized = normalizePath(legacyPath);
  if (!normalized.endsWith(`/${suffix}`)) {
    return [];
  }

  const candidates = new Set<string>();
  const modernDefault = `/rum/v1/${DEFAULT_OPENOBSERVE_ORGANIZATION}/${suffix}`;
  candidates.add(modernDefault);

  const apiMatch = normalized.match(/^\/api\/([^/]+)\/(rum|logs)$/);
  if (apiMatch) {
    const org = apiMatch[1];
    candidates.add(`/rum/v1/${org}/${suffix}`);
    return [...candidates];
  }

  const apiV1Match = normalized.match(/^\/api\/([^/]+)\/v1\/(rum|logs)$/);
  if (apiV1Match) {
    const org = apiV1Match[1];
    candidates.add(`/rum/v1/${org}/${suffix}`);
    return [...candidates];
  }

  const v1Match = normalized.match(/^\/v1\/([^/]+)\/?(rum|logs)$/);
  if (v1Match && v1Match[1] !== DEFAULT_OPENOBSERVE_ORGANIZATION) {
    const org = v1Match[1];
    candidates.add(`/rum/v1/${org}/${suffix}`);
  }

  return [...candidates];
}

function buildOpenObserveRumTargetPaths(kind: OpenObserveIngestKind): string[] {
  const suffix = kind === "rum" ? "rum" : "logs";
  const configuredPath = kind === "rum" ? OPENOBSERVE_PROXY_RUM_PATH : OPENOBSERVE_PROXY_LOG_PATH;
  const configuredCandidates = configuredPath
    ? [configuredPath, ...mapLegacyRumPathToModern(suffix, configuredPath)]
    : [];
  const modernFromLegacy = LEGACY_OPENOBSERVE_UPSTREAM_PATHS[kind].flatMap((legacyPath) =>
    mapLegacyRumPathToModern(suffix, legacyPath),
  );
  const shellEventPaths = buildOpenObserveClientEndpointPathCandidates(suffix);

  return dedupeStrings([
    ...configuredCandidates,
    ...LEGACY_OPENOBSERVE_UPSTREAM_PATHS[kind],
    ...modernFromLegacy,
    ...shellEventPaths,
  ]);
}

function buildOpenObserveProxyUrlCandidates(
  baseUrl: URL,
  kind: OpenObserveIngestKind,
  forwardTarget?: OpenObserveForwardTarget | null,
): string[] {
  const targetPaths = forwardTarget
    ? [forwardTarget.pathname]
    : buildOpenObserveRumTargetPaths(kind);
  if (targetPaths.length === 0) {
    return [];
  }
  const normalizedTargetPaths = targetPaths
    .map((path) => normalizePath(path))
    .filter((path): path is string => Boolean(path));
  if (normalizedTargetPaths.length === 0) {
    return [];
  }

  const basePath = normalizePath(baseUrl.pathname) || "/";
  const legacyPath = LEGACY_OPENOBSERVE_UPSTREAM_PATHS[kind][0] || "";
  const canonicalTargetPath = normalizedTargetPaths[0] || "/";
  const endpointBaseSuffix = `/api/log/events${canonicalTargetPath}`;

  const orderedBasePaths: string[] = [
    stripPathSuffix(basePath, endpointBaseSuffix),
    stripPathSuffix(basePath, legacyPath),
    stripPathSuffix(basePath, canonicalTargetPath),
    basePath,
    "/",
  ];

  const seen = new Set<string>();
  const paths: string[] = [];
  for (const candidateBasePath of orderedBasePaths) {
    for (const normalizedTarget of normalizedTargetPaths) {
      const normalizedCandidate = resolveProxyPath(candidateBasePath, normalizedTarget);
      const compact = normalizePath(normalizedCandidate);
      if (!compact || seen.has(compact)) {
        continue;
      }
      seen.add(compact);
      paths.push(compact);
    }
  }

  return paths.map((pathname) => {
    const candidateUrl = new URL(baseUrl.toString());
    candidateUrl.pathname = pathname;
    candidateUrl.search = forwardTarget?.search ?? "";
    candidateUrl.hash = "";
    return candidateUrl.toString();
  });
}

function readOpenObservePath(value: string | undefined, fallback: string): string {
  return normalizePath(value) || normalizePath(fallback);
}

const OPENOBSERVE_PROXY_URL = asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_PROXY_URL);
const OPENOBSERVE_PROXY_RUM_PATH = readOpenObservePath(
  process.env.APP_LOG_OPENOBSERVE_PROXY_RUM_PATH,
  DEFAULT_OPENOBSERVE_PROXY_RUM_PATH,
);
const OPENOBSERVE_PROXY_LOG_PATH = readOpenObservePath(
  process.env.APP_LOG_OPENOBSERVE_PROXY_LOG_PATH,
  DEFAULT_OPENOBSERVE_PROXY_LOG_PATH,
);
const configuredOpenObserveOrganization = asNonEmptyString(
  process.env.APP_LOG_OPENOBSERVE_ORGANIZATION_IDENTIFIER,
);
const OPENOBSERVE_REPLAY_ORGANIZATION = /^[A-Za-z0-9_-]+$/.test(configuredOpenObserveOrganization)
  ? configuredOpenObserveOrganization
  : DEFAULT_OPENOBSERVE_ORGANIZATION;
const OPENOBSERVE_REPLAY_CLIENT_TOKEN = asNonEmptyString(
  process.env.APP_LOG_OPENOBSERVE_CLIENT_TOKEN,
);
const OPENOBSERVE_PROXY_HMAC_SECRET = asNonEmptyString(
  process.env.APP_LOG_OPENOBSERVE_PROXY_HMAC_SECRET,
);
const DEFAULT_OPENOBSERVE_DIRECT_SITE_ALLOWLIST = ".suncoast.systems";
const OPENOBSERVE_DIRECT_SITE_QUERY_PARAM = "o2site";
const OPENOBSERVE_DIRECT_INTAKE_SITE = asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_SITE);
const OPENOBSERVE_DIRECT_INTAKE_INSECURE_HTTP = /^(1|true|yes|on)$/i.test(
  asNonEmptyString(process.env.APP_LOG_OPENOBSERVE_INSECURE_HTTP),
);
const OPENOBSERVE_DIRECT_INTAKE_SITE_ALLOWLIST = parseOpenObserveSiteAllowlist(
  process.env.APP_LOG_OPENOBSERVE_SITE_ALLOWLIST,
);

function parseOpenObserveSiteAllowlist(value: string | undefined): string[] {
  const source = asNonEmptyString(value) || DEFAULT_OPENOBSERVE_DIRECT_SITE_ALLOWLIST;
  return source
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeOpenObserveHostPattern(value: string): string {
  let normalized = value.trim().toLowerCase();
  if (normalized.startsWith("*.")) {
    normalized = normalized.slice(1);
  }
  return normalized.replace(/\.+$/, "");
}

function isOpenObserveDirectHostAllowed(hostname: string): boolean {
  const normalizedHostname = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!normalizedHostname || normalizedHostname.includes(":")) {
    return false;
  }

  return OPENOBSERVE_DIRECT_INTAKE_SITE_ALLOWLIST.some((entry) => {
    const pattern = normalizeOpenObserveHostPattern(entry);
    if (!pattern) {
      return false;
    }
    if (pattern.startsWith(".")) {
      const suffix = pattern.slice(1);
      return normalizedHostname === suffix || normalizedHostname.endsWith(pattern);
    }
    return normalizedHostname === pattern;
  });
}

function parseOpenObserveDirectIntakeSite(
  value: string,
  trusted: boolean,
): URL | null {
  const rawSite = asNonEmptyString(value);
  if (!rawSite || rawSite.startsWith("//") || /[\s\\<>]/.test(rawSite)) {
    return null;
  }

  const siteUrl = /^https?:\/\//i.test(rawSite)
    ? rawSite
    : `${OPENOBSERVE_DIRECT_INTAKE_INSECURE_HTTP ? "http" : "https"}://${rawSite}`;

  try {
    const parsed = new URL(siteUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (!trusted && parsed.protocol !== "https:" && !OPENOBSERVE_DIRECT_INTAKE_INSECURE_HTTP) {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    if (!trusted && (parsed.pathname !== "/" || parsed.search || parsed.hash)) {
      return null;
    }
    if (!trusted && !isOpenObserveDirectHostAllowed(parsed.hostname)) {
      return null;
    }
    parsed.hash = "";
    return parsed;
  } catch {
    return null;
  }
}

function isRequestHost(url: URL, request: NextRequest): boolean {
  return url.hostname.toLowerCase().replace(/\.+$/, "") ===
    request.nextUrl.hostname.toLowerCase().replace(/\.+$/, "");
}

function resolveOpenObserveDirectIntakeSite(
  request: NextRequest,
  usesServerReplayToken: boolean,
): OpenObserveDirectSiteResolution {
  const configuredSite = parseOpenObserveDirectIntakeSite(OPENOBSERVE_DIRECT_INTAKE_SITE, true);
  if (configuredSite) {
    if (isRequestHost(configuredSite, request)) {
      return {
        url: null,
        reason: "direct_site_matches_request_host",
      };
    }
    return {
      url: configuredSite,
      reason: "",
    };
  }
  if (OPENOBSERVE_DIRECT_INTAKE_SITE) {
    return {
      url: null,
      reason: "direct_invalid_target",
    };
  }

  if (usesServerReplayToken) {
    return { url: null, reason: "direct_no_configured_site" };
  }
  const forwardedSite = asNonEmptyString(
    request.nextUrl.searchParams.get(OPENOBSERVE_DIRECT_SITE_QUERY_PARAM),
  );
  if (!forwardedSite) {
    return {
      url: null,
      reason: "direct_no_site",
    };
  }

  const querySite = parseOpenObserveDirectIntakeSite(forwardedSite, false);
  if (querySite && isRequestHost(querySite, request)) {
    return {
      url: null,
      reason: "direct_site_matches_request_host",
    };
  }
  return {
    url: querySite,
    reason: querySite ? "" : "direct_site_not_allowed",
  };
}

function normalizeLevel(value: unknown): LogLevel | null {
  if (typeof value !== "string") {
    return null;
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
  return null;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return truncateString(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (depth >= MAX_SANITIZE_DEPTH) {
    return "[truncated-depth]";
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_SANITIZE_ARRAY_ITEMS)
      .map((entry) => sanitizeValue(entry, depth + 1));
  }
  if (typeof value === "object") {
    const input = asRecord(value);
    const entries = Object.entries(input).slice(0, MAX_SANITIZE_OBJECT_KEYS);
    const output: Record<string, unknown> = {};
    for (const [key, entryValue] of entries) {
      output[truncateString(key, 80)] = sanitizeValue(entryValue, depth + 1);
    }
    return output;
  }
  return truncateString(String(value));
}

function normalizeTimestamp(value: unknown): string {
  const source = asNonEmptyString(value);
  if (!source) {
    return new Date().toISOString();
  }
  const parsed = new Date(source);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString();
  }
  return parsed.toISOString();
}

function normalizeLogEvent(value: unknown): BrowserClientLogEvent | null {
  const record = asRecord(value);
  const level = normalizeLevel(record.level);
  const scope = truncateString(asNonEmptyString(record.scope), 120);
  const event = truncateString(asNonEmptyString(record.event), 160);
  if (!level || !scope || !event) {
    return null;
  }

  const details = sanitizeValue(record.details);
  const context = sanitizeValue(record.context);

  const normalized: BrowserClientLogEvent = {
    timestamp: normalizeTimestamp(record.timestamp),
    channel: truncateString(asNonEmptyString(record.channel) || "client", 40),
    level,
    scope,
    event,
    ...(details && typeof details === "object" && !Array.isArray(details)
      ? { details: details as Record<string, unknown> }
      : {}),
    ...(context && typeof context === "object" && !Array.isArray(context)
      ? { context: context as Record<string, unknown> }
      : {}),
  };
  return normalized;
}

function levelCounts(events: BrowserClientLogEvent[]): Record<LogLevel, number> {
  const counts: Record<LogLevel, number> = {
    debug: 0,
    info: 0,
    warn: 0,
    error: 0,
  };
  for (const event of events) {
    counts[event.level] += 1;
  }
  return counts;
}

function resolveOpenObserveProxyUrlCandidates(
  kind: OpenObserveIngestKind,
  forwardTarget?: OpenObserveForwardTarget | null,
): string[] {
  if (!OPENOBSERVE_PROXY_URL) {
    return [];
  }

  let parsedBase: URL;
  try {
    parsedBase = new URL(OPENOBSERVE_PROXY_URL);
  } catch {
    return [];
  }

  return buildOpenObserveProxyUrlCandidates(parsedBase, kind, forwardTarget);
}

function buildOpenObserveDirectIntakeUrl(
  request: NextRequest,
  forwardTarget?: OpenObserveForwardTarget | null,
): { url: string; reason: string } {
  if (!forwardTarget) {
    return {
      url: "",
      reason: "direct_requires_forward_target",
    };
  }

  const siteResolution = resolveOpenObserveDirectIntakeSite(
    request,
    forwardTarget.usesServerReplayToken === true,
  );
  if (!siteResolution.url) {
    return {
      url: "",
      reason: siteResolution.reason,
    };
  }

  try {
    const parsed = new URL(siteResolution.url.toString());
    const basePath = normalizePath(parsed.pathname) || "/";
    parsed.pathname = resolveProxyPath(basePath, forwardTarget.pathname);
    parsed.search = forwardTarget.search;
    parsed.hash = "";
    return {
      url: parsed.toString(),
      reason: "",
    };
  } catch {
    return {
      url: "",
      reason: "direct_invalid_target",
    };
  }
}

function summarizeForwardError(value: unknown): string {
  if (value === null || value === undefined) {
    return "unknown";
  }
  if (typeof value === "string") {
    return truncateString(value, 240);
  }
  try {
    return truncateString(JSON.stringify(value), 240);
  } catch {
    return "unknown";
  }
}

function base64UrlEncode(arrayBuffer: ArrayBuffer): string {
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const hmacTextEncoder = new TextEncoder();

function encodeProxyBody(body: ProxyBody): Uint8Array {
  if (typeof body === "string") {
    return hmacTextEncoder.encode(body);
  }
  return body;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const arrayBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(arrayBuffer).set(bytes);
  return arrayBuffer;
}

function toFetchBody(body: ProxyBody): BodyInit {
  if (typeof body === "string") {
    return body;
  }
  return new Blob([toArrayBuffer(body)]);
}

async function forwardToOpenObserveDirectIntake(
  request: NextRequest,
  body: ProxyBody,
  forwardTarget?: OpenObserveForwardTarget | null,
): Promise<ForwardResult> {
  const directTarget = buildOpenObserveDirectIntakeUrl(request, forwardTarget);
  if (!directTarget.url) {
    return {
      sent: false,
      reason: directTarget.reason,
    };
  }

  const headers: Record<string, string> = {};
  const requestContentType = asNonEmptyString(request.headers.get("content-type"));
  if (requestContentType) {
    headers["content-type"] = requestContentType;
  }

  try {
    const response = await fetch(directTarget.url, {
      method: "POST",
      redirect: forwardTarget?.usesServerReplayToken ? "error" : undefined,
      headers,
      body: toFetchBody(body),
      keepalive: true,
    });

    if (response.ok) {
      return {
        sent: true,
        status: response.status,
      };
    }

    return {
      sent: false,
      status: response.status,
      reason: `direct_upstream_${response.status}`,
    };
  } catch (error) {
    return {
      sent: false,
      reason: forwardTarget?.usesServerReplayToken
        ? "direct_forward_failed"
        : `direct_${summarizeForwardError(error)}`,
    };
  }
}

async function buildOpenObserveProxyHeaders(
  request: NextRequest,
  body: ProxyBody,
): Promise<Record<string, string>> {
  if (!OPENOBSERVE_PROXY_HMAC_SECRET) {
    return {};
  }

  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) {
    log.warn("rum_signature_crypto_missing", {
      hasCrypto: typeof cryptoApi !== "undefined",
      hasSubtle: !!cryptoApi?.subtle,
    });
    return {};
  }

  try {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const bodyBytes = encodeProxyBody(body);
    const prefix = hmacTextEncoder.encode(`${timestamp}|`);
    const signedBytes = new Uint8Array(prefix.byteLength + bodyBytes.byteLength);
    signedBytes.set(prefix);
    signedBytes.set(bodyBytes, prefix.byteLength);
    const key = hmacTextEncoder.encode(OPENOBSERVE_PROXY_HMAC_SECRET);
    const signatureKey = await cryptoApi.subtle.importKey(
      "raw",
      key,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await cryptoApi.subtle.sign("HMAC", signatureKey, signedBytes);

    return {
      [RUM_PROXY_TIMESTAMP_HEADER]: timestamp,
      [RUM_PROXY_SIGNATURE_HEADER]: base64UrlEncode(signature),
      [RUM_PROXY_ORIGIN_HEADER]: request.nextUrl.origin,
    };
  } catch (error) {
    log.warn("rum_signature_build_failed", {
      reason: summarizeForwardError(error),
    });
    return {};
  }
}

async function forwardToOpenObserveProxy(
  kind: OpenObserveIngestKind,
  request: NextRequest,
  body: ProxyBody,
  forwardTarget?: OpenObserveForwardTarget | null,
): Promise<ForwardResult> {
  const tryDirectIntake = async (proxyFailure?: ForwardResult): Promise<ForwardResult> => {
    if (!forwardTarget) {
      return proxyFailure ?? {
        sent: false,
        reason: "direct_requires_forward_target",
      };
    }

    const directResult = await forwardToOpenObserveDirectIntake(request, body, forwardTarget);
    if (directResult.sent) {
      log.debug("openobserve_direct_intake_forward_succeeded", {
        path: request.nextUrl.pathname,
        kind,
        forwardPath: forwardTarget.pathname,
        forwardTrackType: forwardTarget.trackType,
        proxyStatus: proxyFailure?.status ?? null,
      });
      return directResult;
    }

    if (proxyFailure) {
      return {
        sent: false,
        status: directResult.status ?? proxyFailure.status,
        reason: `${proxyFailure.reason ?? "proxy_failed"}; ${directResult.reason ?? "direct_failed"}`,
      };
    }

    return directResult;
  };

  const proxyUrls = resolveOpenObserveProxyUrlCandidates(kind, forwardTarget);
  if (proxyUrls.length === 0) {
    const directResult = await tryDirectIntake();
    if (directResult.sent || directResult.reason !== "direct_no_site") {
      return directResult;
    }
    return {
      sent: false,
      reason: OPENOBSERVE_PROXY_URL ? "disabled_invalid_target" : "disabled_no_url",
    };
  }

  const headers: Record<string, string> = {};
  const requestContentType = asNonEmptyString(request.headers.get("content-type"));
  headers["content-type"] = requestContentType || "application/json";

  const proxyAuthHeaders = await buildOpenObserveProxyHeaders(request, body);
  if (
    !proxyAuthHeaders[RUM_PROXY_TIMESTAMP_HEADER] ||
    !proxyAuthHeaders[RUM_PROXY_SIGNATURE_HEADER]
  ) {
    const directResult = await tryDirectIntake();
    if (directResult.sent || directResult.reason !== "direct_no_site") {
      return directResult;
    }
    return {
      sent: false,
      reason: OPENOBSERVE_PROXY_HMAC_SECRET ? "signature_build_failed" : "missing_proxy_signature_secret",
    };
  }

  for (const [headerKey, headerValue] of Object.entries(proxyAuthHeaders)) {
    headers[headerKey] = headerValue;
  }

  try {
    let lastFailure: ForwardResult | null = null;
    const attemptedPaths: string[] = [];

    for (const [index, proxyUrl] of proxyUrls.entries()) {
      const target = new URL(proxyUrl);
      attemptedPaths.push(target.origin + target.pathname);
      const response = await fetch(proxyUrl, {
        method: "POST",
        redirect: forwardTarget?.usesServerReplayToken ? "error" : undefined,
        headers,
        body: toFetchBody(body),
        keepalive: true,
      });

      if (response.ok) {
        return {
          sent: true,
          status: response.status,
        };
      }

      const candidateResult = {
        sent: false as const,
        status: response.status,
        reason: `upstream_${response.status}`,
      };

      if (OPENOBSERVE_PROXY_DEBUG && !forwardTarget?.usesServerReplayToken && response.status !== 404) {
        try {
          const detail = truncateString(await response.text(), 300);
          return {
            ...candidateResult,
            reason: `${candidateResult.reason}: ${detail}`,
          };
        } catch {
          // Ignore debug readback errors and keep normal reason flow.
        }
      }

      if (response.status !== 404 || index + 1 >= proxyUrls.length) {
        if (response.status === 404) {
          return tryDirectIntake(candidateResult);
        }
        return candidateResult;
      }
      lastFailure = candidateResult;
      log.warn("openobserve_forward_retry_candidate_failed", {
        path: request.nextUrl.pathname,
        status: response.status,
        attemptedPath: target.pathname,
        nextPath: new URL(proxyUrls[index + 1]).pathname,
        attemptsTried: attemptedPaths.length,
      });
    }

    if (lastFailure) {
      const debugFailure = OPENOBSERVE_PROXY_DEBUG
        ? {
            ...lastFailure,
            reason: `${lastFailure.reason}: tried=${attemptedPaths.length}:${attemptedPaths.join(" -> ")}`,
          }
        : lastFailure;
      return tryDirectIntake(debugFailure);
    }
  } catch (error) {
    const proxyFailure = {
      sent: false,
      reason: forwardTarget?.usesServerReplayToken
        ? "upstream_forward_failed"
        : summarizeForwardError(error),
    };
    return tryDirectIntake(proxyFailure);
  }

  return {
    sent: false,
    reason: "upstream_forward_failed",
  };
}

export async function handleLogEventsRequest(request: NextRequest) {
  const maxRequestBytes = readPositiveInt(
    process.env.APP_LOG_OPENOBSERVE_MAX_REQUEST_BYTES ||
      process.env.APP_LOG_INGEST_MAX_REQUEST_BYTES,
    DEFAULT_MAX_OPENOBSERVE_SDK_REQUEST_BYTES,
    1024,
    MAX_OPENOBSERVE_SDK_REQUEST_BYTES,
  );
  const maxEvents = readPositiveInt(
    process.env.APP_LOG_INGEST_MAX_EVENTS,
    DEFAULT_MAX_EVENTS,
    1,
    500,
  );

  const rawBody = await request.text();
  if (rawBody.length > maxRequestBytes) {
    log.warn("request_rejected_body_too_large", {
      path: request.nextUrl.pathname,
      length: rawBody.length,
      maxRequestBytes,
    });
    return NextResponse.json(
      {
        ok: false,
        error: "Payload too large.",
      },
      {
        status: 413,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    log.warn("request_rejected_invalid_json", {
      path: request.nextUrl.pathname,
      length: rawBody.length,
    });
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid JSON payload.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  const payload = asRecord(parsedBody);
  const rawEvents = Array.isArray(payload.events) ? payload.events : [];
  const acceptedEvents: BrowserClientLogEvent[] = [];
  for (const entry of rawEvents.slice(0, maxEvents)) {
    const normalized = normalizeLogEvent(entry);
    if (!normalized) {
      continue;
    }
    acceptedEvents.push(normalized);
  }

  if (acceptedEvents.length === 0) {
    log.warn("request_rejected_no_valid_events", {
      path: request.nextUrl.pathname,
      inputCount: rawEvents.length,
    });
    return NextResponse.json(
      {
        ok: false,
        error: "No valid log events found.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  const source = truncateString(asNonEmptyString(payload.source) || "suncoast-shell", 60);
  const counts = levelCounts(acceptedEvents);
  log.info("batch_received", {
    source,
    inputCount: rawEvents.length,
    acceptedCount: acceptedEvents.length,
    droppedCount: rawEvents.length - acceptedEvents.length,
    counts,
    path: request.nextUrl.pathname,
  });

  for (const event of acceptedEvents) {
    if (event.level === "warn") {
      log.warn("client_event", {
        source,
        scope: event.scope,
        event: event.event,
        context: event.context ?? {},
      });
    } else if (event.level === "error") {
      log.error("client_event", {
        source,
        scope: event.scope,
        event: event.event,
        context: event.context ?? {},
      });
    }
  }

  const openObservePayload = JSON.stringify({
    source,
    sentAt: asNonEmptyString((payload as { sentAt?: unknown }).sentAt) || new Date().toISOString(),
    acceptedCount: acceptedEvents.length,
    droppedCount: rawEvents.length - acceptedEvents.length,
    counts,
    events: acceptedEvents,
  });

  const forwardResult = await forwardToOpenObserveProxy("log", request, openObservePayload);

  if (!forwardResult.sent) {
    log.warn("openobserve_forward_failed", {
      source,
      reason: forwardResult.reason,
      status: forwardResult.status,
      path: request.nextUrl.pathname,
    });
  } else {
    log.debug("openobserve_forward_succeeded", {
      source,
      status: forwardResult.status,
      path: request.nextUrl.pathname,
    });
  }

  return NextResponse.json(
    {
      ok: true,
      acceptedCount: acceptedEvents.length,
      droppedCount: rawEvents.length - acceptedEvents.length,
      openobserve: {
        sent: forwardResult.sent,
        reason: forwardResult.reason,
        status: forwardResult.status,
      },
    },
    {
      status: 202,
      headers: NO_STORE_HEADERS,
    },
  );
}

async function handleOpenObserveSdkEventsRequest(
  kind: OpenObserveIngestKind,
  request: NextRequest,
) {
  const maxRequestBytes = readPositiveInt(
    process.env.APP_LOG_OPENOBSERVE_MAX_REQUEST_BYTES ||
      process.env.APP_LOG_INGEST_MAX_REQUEST_BYTES,
    DEFAULT_MAX_OPENOBSERVE_SDK_REQUEST_BYTES,
    1024,
    MAX_OPENOBSERVE_SDK_REQUEST_BYTES,
  );

  const rawBody = new Uint8Array(await request.arrayBuffer());
  if (rawBody.byteLength > maxRequestBytes) {
    log.warn("rum_request_rejected_body_too_large", {
      path: request.nextUrl.pathname,
      length: rawBody.byteLength,
      maxRequestBytes,
    });
    return NextResponse.json(
      {
        ok: false,
        error: "Payload too large.",
      },
      {
        status: 413,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  if (rawBody.byteLength === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "No payload provided.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  const hasForwardQuery = Boolean(asNonEmptyString(request.nextUrl.searchParams.get("o2forward")));
  const forwardTarget = resolveOpenObserveForwardTarget(request);
  if (hasForwardQuery && !forwardTarget) {
    log.warn("openobserve_forward_target_rejected", {
      path: request.nextUrl.pathname,
      kind,
    });
    return NextResponse.json(
      {
        ok: false,
        error: "Unsupported OpenObserve forward target.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      },
    );
  }

  const forwardBody = enrichOpenObserveBodyWithRequestContext(kind, request, rawBody, forwardTarget);
  const forwardResult = await forwardToOpenObserveProxy(kind, request, forwardBody, forwardTarget);
  if (!forwardResult.sent) {
    log.warn("openobserve_sdk_forward_failed", {
      path: request.nextUrl.pathname,
      kind,
      forwardPath: forwardTarget?.pathname ?? null,
      forwardTrackType: forwardTarget?.trackType ?? null,
      contentType: request.headers.get("content-type") ?? null,
      reason: forwardResult.reason,
      status: forwardResult.status,
    });
    const responseStatus =
      forwardResult.status && forwardResult.status >= 400 && forwardResult.status <= 599
        ? forwardResult.status
        : OPENOBSERVE_PROXY_URL
          ? 502
          : 503;
    return NextResponse.json(
      {
        ok: false,
        error: "OpenObserve telemetry forward failed.",
        openobserve: {
          sent: false,
          reason: forwardResult.reason,
          status: forwardResult.status,
        },
      },
      {
        status: responseStatus,
        headers: NO_STORE_HEADERS,
      },
    );
  } else {
    log.debug("openobserve_sdk_forward_succeeded", {
      path: request.nextUrl.pathname,
      kind,
      forwardPath: forwardTarget?.pathname ?? null,
      forwardTrackType: forwardTarget?.trackType ?? null,
      status: forwardResult.status,
    });
  }

  return NextResponse.json(
    {
      ok: true,
      openobserve: {
        sent: forwardResult.sent,
        reason: forwardResult.reason,
        status: forwardResult.status,
      },
    },
    {
      status: 202,
      headers: NO_STORE_HEADERS,
    },
  );
}

export async function handleRumEventsRequest(request: NextRequest) {
  return handleOpenObserveSdkEventsRequest("rum", request);
}

export async function handleLogProxyRequest(request: NextRequest) {
  const path = request.nextUrl.pathname.replace(/\/+$/, "").toLowerCase();
  if (isRumApiPath(path)) {
    return handleOpenObserveSdkEventsRequest("rum", request);
  }
  if (isLogApiPath(path)) {
    if (asNonEmptyString(request.nextUrl.searchParams.get("o2forward"))) {
      return handleOpenObserveSdkEventsRequest("log", request);
    }
    return handleLogEventsRequest(request);
  }

  return NextResponse.json(
    {
      ok: false,
      error: "Unsupported telemetry route.",
    },
    {
      status: 404,
      headers: NO_STORE_HEADERS,
    },
  );
}
