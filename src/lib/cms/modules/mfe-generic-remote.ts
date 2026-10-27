"use client";

import {
  isContractVersionCompatible,
  validateModuleManifest,
} from "@dotcomrow/shell-contract";
import type {
  JsonObject,
  ModuleDefinitionV1,
  ModuleManifestV1,
  ShellRuntimeV1,
} from "@dotcomrow/shell-contract";
import { hasRequiredRole } from "../../auth/roles";
import type { CmsModuleDefinition, CmsModuleMountContext, CmsModuleProps } from "./contract";
import { createShellRuntimeV1 } from "./shell-runtime-v1";
import { normalizeModuleProps } from "./contract";
import {
  createClientLogger,
  summarizeAuthStateForLog,
  summarizeUrlForLog,
} from "@lib/cms/logging";
import { ensureModuleStyles, releaseModuleStyles } from "./runtime";

type PublishChannel = "preview" | "prod";

type GenericRemoteProps = {
  registryKey: string;
  manifestUrl: string;
  entryExport: string;
  version: string;
  mountStrategy: "module" | "iframe";
  sandbox: boolean;
  preload: boolean;
  routeBase: string;
  registryUrl: string;
  channel: string;
  async: Record<string, unknown>;
  input: Record<string, unknown>;
  ui: Record<string, unknown>;
  secured: boolean;
  requiredRole: string;
  requiredRoleSource: string;
  legacyTopLevelRequiredRole: string;
  unauthorizedMessage: string;
  hideWhenUnauthorized: boolean;
};

type RemoteVersionRecord = {
  module_key?: string;
  module_version?: string;
  channel?: string;
  bundle_url?: string;
  manifest_url?: string;
};

type ResolvedRemoteAssets = {
  bundleUrl: string;
  manifestUrl: string;
  contractManifest: ModuleManifestV1 | null;
};

type RemoteModuleDetailsResponse = {
  versions?: unknown;
  latest_preview?: unknown;
  latest_prod?: unknown;
};

type RemoteRegistryEntry = Record<string, unknown>;

type RemoteMountFunction = CmsModuleDefinition["mount"];

const loadedBundleScripts = new Map<string, Promise<void>>();
const log = createClientLogger("mfe-generic-remote");

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number") {
    return String(value);
  }
  return "";
}

function asBoolean(value: unknown, fallback: boolean): boolean {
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

function asBooleanOrNull(value: unknown): boolean | null {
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
  return null;
}

function pickString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = asString(record[key]);
    if (value) {
      return value;
    }
  }
  return "";
}

function pickObject(record: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  for (const key of keys) {
    const value = asRecord(record[key]);
    if (Object.keys(value).length > 0) {
      return value;
    }
  }
  return {};
}

function pickStringFromRecords(records: Record<string, unknown>[], keys: string[]): string {
  for (const record of records) {
    const value = pickString(record, keys);
    if (value) {
      return value;
    }
  }
  return "";
}

function pickBooleanFromRecords(records: Record<string, unknown>[], keys: string[]): boolean | null {
  for (const record of records) {
    for (const key of keys) {
      if (!(key in record)) {
        continue;
      }
      const parsed = asBooleanOrNull(record[key]);
      if (parsed !== null) {
        return parsed;
      }
    }
  }
  return null;
}

function pickRequiredRoleFromRecords(
  records: Record<string, unknown>[],
  keys: string[] = ["requiredRole", "requiredRoleForAccess"],
): string {
  return pickStringFromRecords(records, keys);
}

function pickRequiredRoleForModule(
  securityRecord: Record<string, unknown>,
  sourceRecord: Record<string, unknown>,
): { role: string; source: string } {
  // Canonical setting lives in source.security (or legacy source.access/auth containers).
  const fromSecurity = pickRequiredRoleFromRecords(
    [securityRecord],
    ["requiredRole", "requiredRoleForAccess", "role"],
  );
  if (fromSecurity) {
    return { role: fromSecurity, source: "source.security" };
  }

  // Backward compatibility for older saved modules that only set top-level keys.
  const fromTopLevel = pickRequiredRoleFromRecords(
    [sourceRecord],
    ["requiredRole", "requiredRoleForAccess", "role"],
  );
  if (fromTopLevel) {
    return { role: fromTopLevel, source: "source.top_level" };
  }

  return { role: "", source: "none" };
}

function normalizeRequiredRoleCandidate(value: string): string {
  const normalized = value.trim();
  if (!normalized) {
    return "";
  }
  if (normalized.toLowerCase() === "none") {
    return "";
  }
  return normalized;
}

function normalizeChannel(value: string): PublishChannel | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === "preview" || normalized === "prod") {
    return normalized;
  }
  return null;
}

function inferChannelFromCmsRoot(): PublishChannel | null {
  if (typeof document === "undefined") {
    return null;
  }

  const root = document.getElementById("cms-root");
  if (!root) {
    return null;
  }

  const dataset = (root as HTMLElement).dataset ?? {};
  const explicit = normalizeChannel(asString(dataset.releaseChannel));
  if (explicit) {
    return explicit;
  }

  const cacheKey = asString(dataset.cacheKey).toLowerCase();
  if (!cacheKey) {
    return null;
  }

  const parts = cacheKey.split(":").map((part) => part.trim()).filter(Boolean);
  for (const part of parts) {
    const channel = normalizeChannel(part);
    if (channel) {
      return channel;
    }
  }

  return null;
}

function inferChannel(props: GenericRemoteProps): PublishChannel {
  const explicit = normalizeChannel(props.channel);
  if (explicit) {
    return explicit;
  }

  const fromCmsRoot = inferChannelFromCmsRoot();
  if (fromCmsRoot) {
    return fromCmsRoot;
  }

  return "prod";
}

function toArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function toVersionRecord(value: unknown): RemoteVersionRecord | null {
  const record = asRecord(value);
  const moduleKey = asString(record.module_key ?? record.moduleKey);
  const moduleVersion = asString(record.module_version ?? record.moduleVersion);
  const bundleUrl = asString(record.bundle_url ?? record.bundleUrl);
  const manifestUrl = asString(record.manifest_url ?? record.manifestUrl);
  const channel = asString(record.channel);

  if (!moduleKey && !moduleVersion && !bundleUrl && !manifestUrl) {
    return null;
  }

  return {
    module_key: moduleKey || undefined,
    module_version: moduleVersion || undefined,
    channel: channel || undefined,
    bundle_url: bundleUrl || undefined,
    manifest_url: manifestUrl || undefined,
  };
}

function normalizeGenericRemoteProps(rawProps: unknown): GenericRemoteProps {
  const parsed = normalizeModuleProps(rawProps);
  const source = asRecord(parsed);
  const input = pickObject(source, ["input"]);
  const ui = pickObject(source, ["ui"]);
  const securityFromSourcePrimary = pickObject(source, ["security"]);
  const securityFromSourceLegacy = pickObject(source, ["access", "authorization", "auth"]);
  const securityFromSource =
    Object.keys(securityFromSourcePrimary).length > 0
      ? securityFromSourcePrimary
      : securityFromSourceLegacy;

  const mountStrategyValue = pickString(source, ["mountStrategy", "mount_strategy"]).toLowerCase();
  const mountStrategy = mountStrategyValue === "iframe" ? "iframe" : "module";
  const securedFromSecurityContainer = pickBooleanFromRecords(
    [securityFromSource],
    [
      "enabled",
      "secured",
      "secure",
      "required",
      "requiresSecurity",
      "requireSecurity",
      "requiresAuth",
      "requireAuth",
      "authRequired",
    ],
  );
  const securedFromTopLevel = pickBooleanFromRecords(
    [source],
    [
      "secured",
      "secure",
      "requiresSecurity",
      "requireSecurity",
      "securityRequired",
      "requiresAuth",
      "requireAuth",
      "authRequired",
    ],
  );
  const roleResolution = pickRequiredRoleForModule(securityFromSource, source);
  const requiredRole = roleResolution.role;
  const requiredRoleSource = roleResolution.source;
  const topLevelRequiredRole = pickRequiredRoleFromRecords([source]);
  const roleRequiresSecurity = Boolean(normalizeRequiredRoleCandidate(requiredRole));
  const secured =
    securedFromSecurityContainer === true || securedFromTopLevel === true || roleRequiresSecurity
      ? true
      : securedFromSecurityContainer === false || securedFromTopLevel === false
        ? false
        : false;
  const unauthorizedMessageFromSecurity = pickStringFromRecords([securityFromSource], [
    "unauthorizedMessage",
    "unauthorized_message",
    "accessDeniedMessage",
    "access_denied_message",
    "accessDeniedText",
    "access_denied_text",
  ]);
  const unauthorizedMessage =
    unauthorizedMessageFromSecurity
    || pickStringFromRecords([source, input, ui], [
    "unauthorizedMessage",
    "unauthorized_message",
    "accessDeniedMessage",
    "access_denied_message",
    "accessDeniedText",
    "access_denied_text",
  ]);
  const hideFromSecurity = pickBooleanFromRecords(
    [securityFromSource],
    [
      "hideWhenUnauthorized",
      "hide_when_unauthorized",
      "hideIfUnauthorized",
      "hide_if_unauthorized",
      "hideWhenDenied",
      "hide_when_denied",
    ],
  );
  const hideWhenUnauthorized =
    hideFromSecurity
    ?? pickBooleanFromRecords(
      [source, input, ui],
      [
        "hideWhenUnauthorized",
        "hide_when_unauthorized",
        "hideIfUnauthorized",
        "hide_if_unauthorized",
        "hideWhenDenied",
        "hide_when_denied",
      ],
    ) ?? false;

  if (requiredRoleSource === "source.top_level" && topLevelRequiredRole) {
    log.warn("top_level_required_role_compat_mode", {
      registryKey: pickString(source, ["registryKey", "registry_key", "moduleKey", "module_key"]),
      topLevelRequiredRole,
    });
  }

  return {
    registryKey: pickString(source, ["registryKey", "registry_key", "moduleKey", "module_key"]),
    manifestUrl: pickString(source, ["manifestUrl", "manifest_url"]),
    entryExport: pickString(source, ["entryExport", "entry_export"]) || "mount",
    version: pickString(source, ["version", "moduleVersion", "module_version"]) || "latest",
    mountStrategy,
    sandbox: asBoolean(source.sandbox, true),
    preload: asBoolean(source.preload, false),
    routeBase: pickString(source, ["routeBase", "route_base"]),
    registryUrl: pickString(source, [
      "registryUrl",
      "registry_url",
      "moduleRegistryUrl",
      "module_registry_url",
    ]),
    channel: pickString(source, ["channel", "releaseChannel", "release_channel"]),
    async: pickObject(source, ["async"]),
    input,
    ui,
    secured,
    requiredRole,
    requiredRoleSource,
    legacyTopLevelRequiredRole: requiredRoleSource === "none" ? topLevelRequiredRole : "",
    unauthorizedMessage,
    hideWhenUnauthorized,
  };
}

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  log.debug("fetch_json_start", { url: summarizeUrlForLog(url) });
  const response = await fetch(url, {
    method: "GET",
    headers: {
      accept: "application/json",
    },
    signal,
  });

  if (!response.ok) {
    log.error("fetch_json_failed", {
      status: response.status,
      url: summarizeUrlForLog(url),
    });
    throw new Error(`Request failed (${response.status}) for ${url}`);
  }

  log.debug("fetch_json_success", {
    status: response.status,
    url: summarizeUrlForLog(url),
  });
  return (await response.json()) as T;
}

function ensureRemoteScriptLoaded(bundleUrl: string): Promise<void> {
  const normalizedUrl = bundleUrl.trim();
  if (!normalizedUrl) {
    return Promise.reject(new Error("Remote bundle URL is missing."));
  }

  const existing = loadedBundleScripts.get(normalizedUrl);
  if (existing) {
    return existing;
  }

  const promise = new Promise<void>((resolve, reject) => {
    const existingScript = Array.from(
      document.querySelectorAll<HTMLScriptElement>("script[data-cms-remote-bundle]"),
    ).find((candidate) => candidate.dataset.cmsRemoteBundle === normalizedUrl);
    if (existingScript) {
      if (existingScript.dataset.cmsRemoteBundleLoaded === "true") {
        resolve();
        return;
      }
      existingScript.addEventListener("load", () => resolve(), { once: true });
      existingScript.addEventListener(
        "error",
        () => reject(new Error(`Failed to load remote bundle script: ${normalizedUrl}`)),
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = normalizedUrl;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.dataset.cmsRemoteBundle = normalizedUrl;
    script.addEventListener(
      "load",
      () => {
        script.dataset.cmsRemoteBundleLoaded = "true";
        resolve();
      },
      { once: true },
    );
    script.addEventListener(
      "error",
      () => {
        reject(new Error(`Failed to load remote bundle script: ${normalizedUrl}`));
      },
      { once: true },
    );
    document.head.appendChild(script);
  });

  const trackedPromise = promise.catch((error) => {
    loadedBundleScripts.delete(normalizedUrl);
    throw error;
  });
  loadedBundleScripts.set(normalizedUrl, trackedPromise);
  return trackedPromise;
}

function safeJoinUrl(baseUrl: string, candidate: string): string {
  const normalized = candidate.trim();
  if (!normalized) {
    return "";
  }
  try {
    return new URL(normalized, baseUrl).toString();
  } catch {
    return normalized;
  }
}

function extractBundleUrlFromManifest(manifest: Record<string, unknown>, manifestUrl: string): string {
  const directBundleUrl = pickString(manifest, ["bundle_url", "bundleUrl"]);
  if (directBundleUrl) {
    return safeJoinUrl(manifestUrl, directBundleUrl);
  }

  const bundle = asRecord(manifest.bundle);
  const nestedBundleUrl = pickString(bundle, ["url", "bundle_url", "bundleUrl", "file_name", "fileName"]);
  if (nestedBundleUrl) {
    return safeJoinUrl(manifestUrl, nestedBundleUrl);
  }

  return "";
}

function readRuntimeRegistryUrl(): string {
  if (typeof window === "undefined") {
    return "";
  }
  const runtime = asRecord((window as Window & { __SUNCOAST_RUNTIME__?: unknown }).__SUNCOAST_RUNTIME__);
  const runtimeModuleRegistry = asRecord(runtime.moduleRegistry);
  const runtimeModuleRegistryAlt = asRecord(runtime.module_registry);
  const runtimeCms = asRecord(runtime.cms);
  const runtimeCmsRegistry = asRecord(runtimeCms.moduleRegistry);

  const candidates = [
    runtime.moduleRegistryUrl,
    runtime.module_registry_url,
    runtimeModuleRegistry.url,
    runtimeModuleRegistry.registryUrl,
    runtimeModuleRegistryAlt.url,
    runtimeCms.moduleRegistryUrl,
    runtimeCms.module_registry_url,
    runtimeCmsRegistry.url,
    runtimeCmsRegistry.registryUrl,
  ];

  for (const candidate of candidates) {
    const value = asString(candidate).replace(/\/+$/g, "");
    if (value) {
      return value;
    }
  }
  return "";
}

function resolveRegistryBaseUrl(props: GenericRemoteProps): string {
  const explicitRegistryUrl = props.registryUrl.replace(/\/+$/g, "");
  if (explicitRegistryUrl) {
    return explicitRegistryUrl;
  }

  const runtimeRegistryUrl = readRuntimeRegistryUrl();
  if (runtimeRegistryUrl) {
    return runtimeRegistryUrl;
  }

  if (!props.manifestUrl) {
    return "";
  }

  try {
    return new URL(props.manifestUrl).origin;
  } catch {
    return "";
  }
}

function pickLatestVersionRecord(
  details: RemoteModuleDetailsResponse,
  preferredChannel: PublishChannel,
): RemoteVersionRecord | null {
  const latestPreview = toVersionRecord(details.latest_preview);
  const latestProd = toVersionRecord(details.latest_prod);

  if (preferredChannel === "preview") {
    if (latestPreview) {
      return latestPreview;
    }
    if (latestProd) {
      return latestProd;
    }
  } else {
    if (latestProd) {
      return latestProd;
    }
    if (latestPreview) {
      return latestPreview;
    }
  }

  for (const item of toArray(details.versions)) {
    const record = toVersionRecord(item);
    if (record) {
      return record;
    }
  }
  return null;
}

function isNotFoundRequestError(error: unknown): boolean {
  return (
    error instanceof Error
    && error.message.includes("Request failed (404)")
  );
}

async function resolveVersionRecordFromRegistry(
  props: GenericRemoteProps,
  signal: AbortSignal,
): Promise<RemoteVersionRecord | null> {
  if (!props.registryKey) {
    return null;
  }

  const registryBaseUrl = resolveRegistryBaseUrl(props);
  if (!registryBaseUrl) {
    return null;
  }

  const channel = inferChannel(props);
  const encodedModuleKey = encodeURIComponent(props.registryKey);
  const normalizedVersion = props.version.trim().toLowerCase();

  if (normalizedVersion && normalizedVersion !== "latest") {
    const encodedVersion = encodeURIComponent(props.version);
    const withChannelUrl =
      `${registryBaseUrl}/api/modules/${encodedModuleKey}/${encodedVersion}`
      + `?channel=${encodeURIComponent(channel)}`;

    try {
      const withChannel = await fetchJson<RemoteVersionRecord>(withChannelUrl, signal);
      const withChannelRecord = toVersionRecord(withChannel);
      if (withChannelRecord) {
        return withChannelRecord;
      }
    } catch (error) {
      if (!isNotFoundRequestError(error)) {
        throw error;
      }
    }

    const withoutChannelUrl = `${registryBaseUrl}/api/modules/${encodedModuleKey}/${encodedVersion}`;
    const withoutChannel = await fetchJson<RemoteVersionRecord>(withoutChannelUrl, signal);
    return toVersionRecord(withoutChannel);
  }

  const detailsUrl = `${registryBaseUrl}/api/modules/${encodedModuleKey}`;
  const details = await fetchJson<RemoteModuleDetailsResponse>(detailsUrl, signal);
  return pickLatestVersionRecord(details, channel);
}

function contractManifestFromPublishedManifest(
  publishedManifest: Record<string, unknown>,
  manifestUrl: string,
): ModuleManifestV1 | null {
  const nested = asRecord(publishedManifest.contract_manifest ?? publishedManifest.contractManifest);
  const candidate = Object.keys(nested).length > 0
    ? nested
    : publishedManifest.kind === "suncoast.module"
      ? publishedManifest
      : null;
  if (!candidate) return null;

  const validation = validateModuleManifest(candidate);
  if (!validation.valid || !validation.value) {
    log.warn("contract_manifest_invalid", {
      manifestUrl: summarizeUrlForLog(manifestUrl),
      issues: validation.issues.map((issue) => `${issue.path}:${issue.code}`),
    });
    return null;
  }
  return validation.value;
}

async function resolveRemoteAssets(
  props: GenericRemoteProps,
  context: CmsModuleMountContext,
): Promise<ResolvedRemoteAssets> {
  const versionRecord = await resolveVersionRecordFromRegistry(props, context.signal);
  const manifestUrl = versionRecord?.manifest_url || props.manifestUrl;
  let publishedManifest: Record<string, unknown> | null = null;

  if (manifestUrl) {
    try {
      publishedManifest = await fetchJson<Record<string, unknown>>(manifestUrl, context.signal);
    } catch (error) {
      if (!versionRecord?.bundle_url) throw error;
      log.warn("module_manifest_unavailable", {
        registryKey: props.registryKey,
        manifestUrl: summarizeUrlForLog(manifestUrl),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const contractManifest = publishedManifest
    ? contractManifestFromPublishedManifest(publishedManifest, manifestUrl)
    : null;
  const manifestBundleUrl = publishedManifest && manifestUrl
    ? extractBundleUrlFromManifest(publishedManifest, manifestUrl)
    : "";
  const contractEntryUrl = contractManifest && manifestUrl
    ? safeJoinUrl(manifestUrl, contractManifest.execution.entry)
    : "";
  const bundleUrl = versionRecord?.bundle_url || manifestBundleUrl || contractEntryUrl;
  if (!bundleUrl) {
    throw new Error("Unable to resolve remote bundle URL for this module.");
  }

  return { bundleUrl, manifestUrl, contractManifest };
}

function isModuleDefinition(value: unknown): value is CmsModuleDefinition {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return typeof (value as CmsModuleDefinition).mount === "function";
}

function toMountFunction(value: unknown): RemoteMountFunction | null {
  if (typeof value !== "function") {
    return null;
  }
  return value as RemoteMountFunction;
}

function buildMountOnlyDefinition(
  moduleKey: string,
  version: string,
  mount: RemoteMountFunction,
  options: {
    getStyles?: CmsModuleDefinition["getStyles"];
    resolveProps?: CmsModuleDefinition["resolveProps"];
  } = {},
): CmsModuleDefinition {
  return {
    moduleKey: moduleKey || "mfe-generic-remote",
    version: version || "latest",
    provider: "mfe",
    componentType: "mfe.remote",
    supportsAsyncConfig: true,
    mount,
    resolveProps: options.resolveProps,
    getStyles: options.getStyles,
  };
}

function extractStylesGetter(entry: RemoteRegistryEntry): CmsModuleDefinition["getStyles"] | undefined {
  const candidate = entry.getStyles;
  if (typeof candidate === "function") {
    return candidate as CmsModuleDefinition["getStyles"];
  }
  return undefined;
}

function attachDefinitionDefaults(
  entry: RemoteRegistryEntry,
  definition: CmsModuleDefinition,
): CmsModuleDefinition {
  const getStyles = definition.getStyles ?? extractStylesGetter(entry);
  if (getStyles && definition.getStyles !== getStyles) {
    log.debug("remote_definition_attached_entry_getStyles", {
      moduleKey: definition.moduleKey,
      version: definition.version,
      hasResolveProps: Boolean(definition.resolveProps),
    });
  }
  return getStyles && definition.getStyles !== getStyles
    ? { ...definition, getStyles }
    : definition;
}

function resolveRemoteDefinitionFromEntry(
  entry: RemoteRegistryEntry,
  props: GenericRemoteProps,
): CmsModuleDefinition | null {
  const exportName = props.entryExport.trim();
  const exportValue = exportName ? entry[exportName] : undefined;

  if (isModuleDefinition(exportValue)) {
    log.debug("remote_definition_resolved", {
      registryKey: props.registryKey,
      entryExport: exportName,
      source: "entryExport",
      hasGetStyles: Boolean((exportValue as CmsModuleDefinition).getStyles),
      hasResolveProps: Boolean((exportValue as CmsModuleDefinition).resolveProps),
    });
    return attachDefinitionDefaults(entry, exportValue);
  }

  if (exportName === "createCmsModuleDefinition" && typeof exportValue === "function") {
    const definition = (exportValue as (moduleKey?: string) => unknown)(props.registryKey || undefined);
    if (isModuleDefinition(definition)) {
      const resolved = attachDefinitionDefaults(entry, definition);
      log.debug("remote_definition_resolved", {
        registryKey: props.registryKey,
        entryExport: exportName,
        source: "createCmsModuleDefinition",
        hasGetStyles: Boolean(resolved.getStyles),
        hasResolveProps: Boolean(resolved.resolveProps),
      });
      return resolved;
    }
  }

  const exportMount = toMountFunction(exportValue);
  if (exportName === "mount" && exportMount) {
    const resolved = buildMountOnlyDefinition(props.registryKey, props.version, exportMount, {
      getStyles: extractStylesGetter(entry),
    });
    log.debug("remote_definition_resolved", {
      registryKey: props.registryKey,
      entryExport: exportName,
      source: "entryExportMountFallback",
      hasGetStyles: Boolean(resolved.getStyles),
      hasResolveProps: Boolean(resolved.resolveProps),
    });
    return resolved;
  }

  if (isModuleDefinition(entry.cmsModuleDefinition)) {
    const resolved = attachDefinitionDefaults(entry, entry.cmsModuleDefinition);
    log.debug("remote_definition_resolved", {
      registryKey: props.registryKey,
      entryExport: exportName,
      source: "entryCmsModuleDefinition",
      hasGetStyles: Boolean(resolved.getStyles),
      hasResolveProps: Boolean(resolved.resolveProps),
    });
    return resolved;
  }

  if (typeof entry.createCmsModuleDefinition === "function") {
    const definition = (
      entry.createCmsModuleDefinition as (moduleKey?: string) => unknown
    )(props.registryKey || undefined);
    if (isModuleDefinition(definition)) {
      const resolved = attachDefinitionDefaults(entry, definition);
      log.debug("remote_definition_resolved", {
        registryKey: props.registryKey,
        entryExport: exportName,
        source: "entryCreateCmsModuleDefinition",
        hasGetStyles: Boolean(resolved.getStyles),
        hasResolveProps: Boolean(resolved.resolveProps),
      });
      return resolved;
    }
  }

  const fallbackMount = toMountFunction(entry.mount);
  if (fallbackMount) {
    const resolved = buildMountOnlyDefinition(props.registryKey, props.version, fallbackMount, {
      getStyles: extractStylesGetter(entry),
    });
    log.debug("remote_definition_resolved", {
      registryKey: props.registryKey,
      entryExport: exportName,
      source: "entryMountFallback",
      hasGetStyles: Boolean(resolved.getStyles),
      hasResolveProps: Boolean(resolved.resolveProps),
    });
    return resolved;
  }

  log.warn("remote_definition_not_resolved", {
    registryKey: props.registryKey,
    entryExport: exportName,
    entryKeys: Object.keys(entry),
  });
  return null;
}

function getRemoteRegistryEntry(moduleKey: string): RemoteRegistryEntry | null {
  const registry = asRecord(
    (globalThis as typeof globalThis & { SuncoastMfeRegistry?: unknown }).SuncoastMfeRegistry,
  );
  const entry = asRecord(registry[moduleKey]);
  if (Object.keys(entry).length === 0) {
    return null;
  }
  return entry;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeRequiredRole(value: string): string {
  return normalizeRequiredRoleCandidate(value);
}

function isAuthorizedForModule(
  context: CmsModuleMountContext,
  moduleProps: GenericRemoteProps,
): {
  ok: boolean;
  message: string;
  hide: boolean;
} {
  if (!moduleProps.secured) {
    log.debug("module_access_bypass_unsecured", {
      registryKey: moduleProps.registryKey,
    });
    return { ok: true, message: "", hide: false };
  }

  const accessToken = asString(context.environment.auth?.accessToken);
  const idToken = asString(context.environment.auth?.idToken);
  const isAuthenticated =
    Boolean(context.environment.auth?.isAuthenticated)
    || Boolean(accessToken || idToken);

  if (!isAuthenticated) {
    log.warn("module_access_denied_not_authenticated", {
      registryKey: moduleProps.registryKey,
      auth: summarizeAuthStateForLog(context.environment.auth as unknown as Record<string, unknown>),
    });
    return {
      ok: false,
      message: moduleProps.unauthorizedMessage || "Sign in is required to access this module.",
      hide: moduleProps.hideWhenUnauthorized,
    };
  }

  const requiredRole = normalizeRequiredRole(moduleProps.requiredRole);
  if (!requiredRole && moduleProps.requiredRoleSource === "none") {
    log.warn("module_access_denied_missing_security_role_config", {
      registryKey: moduleProps.registryKey,
      secured: moduleProps.secured,
      requiredRoleSource: moduleProps.requiredRoleSource,
    });
    return {
      ok: false,
      message:
        moduleProps.unauthorizedMessage
        || "Module security is enabled but no required role is configured.",
      hide: moduleProps.hideWhenUnauthorized,
    };
  }
  const legacyTopLevelRequiredRole = normalizeRequiredRole(moduleProps.legacyTopLevelRequiredRole);
  if (!requiredRole && legacyTopLevelRequiredRole) {
    log.warn("module_access_denied_legacy_role_only", {
      registryKey: moduleProps.registryKey,
      legacyTopLevelRequiredRole,
    });
    return {
      ok: false,
      message:
        moduleProps.unauthorizedMessage
        || "Module access role configuration is out of date. Re-save this module configuration.",
      hide: moduleProps.hideWhenUnauthorized,
    };
  }
  if (!requiredRole) {
    log.info("module_access_granted_no_role_required", {
      registryKey: moduleProps.registryKey,
      secured: moduleProps.secured,
    });
    return { ok: true, message: "", hide: false };
  }

  if (!hasRequiredRole(requiredRole, accessToken, idToken)) {
    log.warn("module_access_denied_missing_role", {
      registryKey: moduleProps.registryKey,
      requiredRole,
      requiredRoleSource: moduleProps.requiredRoleSource,
      hideWhenUnauthorized: moduleProps.hideWhenUnauthorized,
      auth: summarizeAuthStateForLog(context.environment.auth as unknown as Record<string, unknown>),
    });
    return {
      ok: false,
      message:
        moduleProps.unauthorizedMessage
        || `Your account is missing the required role: ${requiredRole}.`,
      hide: moduleProps.hideWhenUnauthorized,
    };
  }

  log.info("module_access_granted", {
    registryKey: moduleProps.registryKey,
    requiredRole,
    requiredRoleSource: moduleProps.requiredRoleSource,
  });
  return { ok: true, message: "", hide: false };
}

function renderUnauthorizedModuleState(
  context: CmsModuleMountContext,
  message: string,
  hide: boolean,
): void {
  context.element.dataset.cmsModuleAccess = "denied";
  if (hide) {
    context.element.hidden = true;
    context.element.innerHTML = "";
    log.info("module_access_denied_hidden", {
      moduleKey: context.moduleKey,
    });
    return;
  }
  context.element.hidden = false;
  context.element.innerHTML = `
    <section class="cms-module-access-denied" role="status" aria-live="polite">
      <h3 class="cms-module-access-denied__title">Access Restricted</h3>
      <p class="cms-module-access-denied__message">${escapeHtml(message)}</p>
    </section>
  `;
  log.info("module_access_denied_rendered_message", {
    moduleKey: context.moduleKey,
  });
}

function buildRemoteModuleProps(props: GenericRemoteProps): CmsModuleProps {
  const mergedUiInput = {
    ...props.input,
    ...props.ui,
  };
  return normalizeModuleProps({
    ...mergedUiInput,
    async: props.async,
    input: props.input,
    ui: props.ui,
    registryKey: props.registryKey,
    manifestUrl: props.manifestUrl,
    version: props.version,
    routeBase: props.routeBase,
    secured: props.secured,
    requiredRole: props.requiredRole,
    legacyTopLevelRequiredRole: props.legacyTopLevelRequiredRole,
    unauthorizedMessage: props.unauthorizedMessage,
    hideWhenUnauthorized: props.hideWhenUnauthorized,
    security: {
      enabled: props.secured,
      requiredRole: props.requiredRole,
      unauthorizedMessage: props.unauthorizedMessage,
      hideWhenUnauthorized: props.hideWhenUnauthorized,
    },
  });
}

function resolveVmStatisticsTarget(props: CmsModuleProps): string {
  const source = asRecord(props);
  const properties = asRecord(source.properties);
  const configKeys = [
    "vmStats",
    "vm_stats",
    "vmStatsConfig",
    "vm_stats_config",
    "vmStatsService",
    "vm_stats_service",
  ];
  for (const parent of [source, properties]) {
    for (const key of configKeys) {
      const config = asRecord(parent[key]);
      const baseUrl = asString(config.baseUrl) || asString(config.base_url);
      if (baseUrl) return baseUrl;
    }
  }
  return "/vm-stats";
}

function createRemoteContractRuntime(
  context: CmsModuleMountContext,
  moduleProps: GenericRemoteProps,
  resolvedProps: CmsModuleProps,
  moduleVersion: string,
  manifest?: ModuleManifestV1,
): ShellRuntimeV1 {
  const syncPolicy = manifest?.capabilities.find((capability) => capability.name === "sync")?.configuration;
  const realtimePolicy = manifest?.capabilities.find((capability) => capability.name === "realtime")?.configuration;
  return createShellRuntimeV1({
    moduleKey: moduleProps.registryKey,
    moduleVersion,
    instanceId: context.contractRuntime?.module.instanceId
      ? `${context.contractRuntime.module.instanceId}:${moduleProps.registryKey}`
      : `${moduleProps.registryKey}:${Date.now()}:${Math.random().toString(16).slice(2)}`,
    signal: context.signal,
    environment: context.environment,
    targets: {
      "module-registry": resolveRegistryBaseUrl(moduleProps),
      "vm-statistics": resolveVmStatisticsTarget(resolvedProps),
    },
    ...(syncPolicy ? { syncPolicy } : {}),
    ...(realtimePolicy ? { realtimePolicy } : {}),
  });
}

function isContractOnlyManifest(manifest: ModuleManifestV1): boolean {
  return asString(asRecord(manifest.metadata).migrationMode).toLowerCase() === "contract-only";
}

function prefersContractNativeIntegration(manifest: ModuleManifestV1): boolean {
  return isContractOnlyManifest(manifest)
    || asString(asRecord(manifest.metadata).preferredIntegration) === "contractModuleDefinition";
}

function resolveContractDefinition(
  manifest: ModuleManifestV1,
): ModuleDefinitionV1 | null {
  const bundleGlobal = asString(asRecord(manifest.metadata).bundleGlobal);
  if (!bundleGlobal) {
    log.warn("contract_bundle_global_missing", {
      moduleKey: manifest.identity.moduleKey,
      exportName: manifest.execution.exportName,
    });
    return null;
  }

  const globals = globalThis as typeof globalThis & Record<string, unknown>;
  const bundleExports = asRecord(globals[bundleGlobal]);
  const candidate = bundleExports[manifest.execution.exportName];
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    log.warn("contract_definition_export_missing", {
      moduleKey: manifest.identity.moduleKey,
      bundleGlobal,
      exportName: manifest.execution.exportName,
    });
    return null;
  }

  const definition = candidate as Partial<ModuleDefinitionV1>;
  if (typeof definition.create !== "function" || !definition.manifest) {
    log.warn("contract_definition_invalid", {
      moduleKey: manifest.identity.moduleKey,
      bundleGlobal,
      exportName: manifest.execution.exportName,
    });
    return null;
  }
  return definition as ModuleDefinitionV1;
}

function assertContractRuntimeRequirements(
  manifest: ModuleManifestV1,
  runtime: ShellRuntimeV1,
): void {
  if (!isContractVersionCompatible(runtime.contract.version, manifest.contract.supported)) {
    throw new Error(
      `Module '${manifest.identity.moduleKey}' does not support shell contract ${runtime.contract.version}.`,
    );
  }

  const unavailable = manifest.capabilities
    .filter((requirement) => requirement.level === "required")
    .filter((requirement) => {
      const grant = runtime.capabilities.find((candidate) => candidate.name === requirement.name);
      return !grant || grant.available === false;
    })
    .map((requirement) => requirement.name);
  if (unavailable.length > 0) {
    throw new Error(
      `Module '${manifest.identity.moduleKey}' is missing required shell capabilities: ${unavailable.join(", ")}.`,
    );
  }
}

async function mountContractRemoteModule(
  context: CmsModuleMountContext,
  moduleProps: GenericRemoteProps,
  remoteProps: CmsModuleProps,
  publishedManifest: ModuleManifestV1,
): Promise<() => void> {
  const definition = resolveContractDefinition(publishedManifest);
  if (!definition) {
    throw new Error(
      `Remote module '${publishedManifest.identity.moduleKey}' did not expose its contract definition.`,
    );
  }
  if (definition.manifest.identity.moduleKey !== publishedManifest.identity.moduleKey) {
    throw new Error(
      `Contract definition module key '${definition.manifest.identity.moduleKey}' does not match published module '${publishedManifest.identity.moduleKey}'.`,
    );
  }

  const runtime = createRemoteContractRuntime(
    context,
    moduleProps,
    remoteProps,
    publishedManifest.identity.version,
    publishedManifest,
  );
  assertContractRuntimeRequirements(publishedManifest, runtime);
  const instance = definition.create({
    runtime,
    props: remoteProps as JsonObject,
  });
  let unmounted = false;
  const unmount = async (): Promise<void> => {
    if (unmounted) return;
    unmounted = true;
    context.signal.removeEventListener("abort", onAbort);
    await instance.unmount();
  };
  const onAbort = () => void unmount();

  try {
    await instance.init?.();
    await instance.mount({ element: context.element });
    context.signal.addEventListener("abort", onAbort, { once: true });
    const health = await instance.health?.();
    log.info("contract_native_mount_success", {
      registryKey: moduleProps.registryKey,
      moduleVersion: publishedManifest.identity.version,
      contractVersion: runtime.contract.version,
      health: health?.status ?? "not_reported",
    });
  } catch (error) {
    await unmount();
    throw error;
  }

  return () => void unmount();
}

async function mountGenericRemoteModule(
  context: CmsModuleMountContext,
  moduleProps: GenericRemoteProps,
): Promise<void | (() => void)> {
  log.info("module_mount_start", {
    moduleKey: context.moduleKey,
    registryKey: moduleProps.registryKey,
    manifestUrl: summarizeUrlForLog(moduleProps.manifestUrl),
    version: moduleProps.version,
    channel: moduleProps.channel,
    secured: moduleProps.secured,
    requiredRole: moduleProps.requiredRole,
    requiredRoleSource: moduleProps.requiredRoleSource,
  });
  if (moduleProps.mountStrategy !== "module") {
    throw new Error(
      `Mount strategy '${moduleProps.mountStrategy}' is not supported by the shell runtime.`,
    );
  }

  const registryKey = moduleProps.registryKey.trim();
  if (!registryKey) {
    throw new Error("Missing required registryKey for mfe-generic-remote module.");
  }

  const access = isAuthorizedForModule(context, moduleProps);
  if (!access.ok) {
    renderUnauthorizedModuleState(context, access.message, access.hide);
    return;
  }
  delete context.element.dataset.cmsModuleAccess;
  context.element.hidden = false;

  const remoteAssets = await resolveRemoteAssets(moduleProps, context);
  const { bundleUrl, contractManifest } = remoteAssets;
  log.info("module_bundle_resolved", {
    registryKey,
    bundleUrl: summarizeUrlForLog(bundleUrl),
    manifestUrl: summarizeUrlForLog(remoteAssets.manifestUrl),
    hasContractManifest: Boolean(contractManifest),
    contractNativeEligible: contractManifest
      ? prefersContractNativeIntegration(contractManifest)
      : false,
  });
  if (moduleProps.preload) {
    void ensureRemoteScriptLoaded(bundleUrl);
    log.debug("module_bundle_preload_started", { registryKey });
  }
  await ensureRemoteScriptLoaded(bundleUrl);
  log.info("module_bundle_loaded", { registryKey });

  if (context.signal.aborted) {
    log.warn("module_mount_aborted", { registryKey });
    return;
  }

  const remoteProps = buildRemoteModuleProps(moduleProps);
  if (contractManifest && prefersContractNativeIntegration(contractManifest)) {
    try {
      return await mountContractRemoteModule(context, moduleProps, remoteProps, contractManifest);
    } catch (error) {
      if (isContractOnlyManifest(contractManifest)) {
        log.error("contract_native_mount_failed", {
          registryKey,
          moduleVersion: contractManifest.identity.version,
          fallbackAllowed: false,
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
      log.warn("contract_native_mount_fallback", {
        registryKey,
        moduleVersion: contractManifest.identity.version,
        fallbackAllowed: true,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const registryEntry = getRemoteRegistryEntry(registryKey);
  if (!registryEntry) {
    log.error("module_registry_entry_missing", { registryKey });
    throw new Error(`Remote module '${registryKey}' did not register in SuncoastMfeRegistry.`);
  }

  const remoteDefinition = resolveRemoteDefinitionFromEntry(registryEntry, moduleProps);
  if (!remoteDefinition) {
    log.error("module_remote_definition_missing_export", {
      registryKey,
      entryExport: moduleProps.entryExport,
    });
    throw new Error(
      `Remote module '${registryKey}' does not expose a usable mount export '${moduleProps.entryExport}'.`,
    );
  }

  const resolvedRemoteProps = remoteDefinition.resolveProps
    ? normalizeModuleProps(remoteDefinition.resolveProps(remoteProps))
    : remoteProps;
  if (remoteDefinition.getStyles) {
    log.debug("module_style_getter_attached", {
      registryKey,
      hasGetStyles: true,
      componentType: remoteDefinition.componentType,
    });
  } else {
    log.debug("module_style_getter_missing", {
      registryKey,
      componentType: remoteDefinition.componentType,
      source: "mfe-generic-remote",
    });
  }
  const remoteStyles = ensureModuleStyles(context.element, remoteDefinition);
  log.debug("module_style_keys", {
    registryKey,
    remoteStylesCount: remoteStyles.length,
  });

  let cleanup: unknown;
  try {
    const contractRuntime = createRemoteContractRuntime(
      context,
      moduleProps,
      resolvedRemoteProps,
      remoteDefinition.version,
    );
    cleanup = await remoteDefinition.mount({
      ...context,
      moduleKey: registryKey,
      props: resolvedRemoteProps,
      contractRuntime,
    });
  } catch (error) {
    releaseModuleStyles(remoteStyles);
    throw error;
  }
  const handleCleanup = (): void => {
    if (typeof cleanup === "function") {
      cleanup();
    }
    releaseModuleStyles(remoteStyles);
  };
  log.info("module_mount_success", {
    registryKey,
    resolvedModuleKey: registryKey,
  });
  return handleCleanup;
}

export const mfeGenericRemoteModule: CmsModuleDefinition = {
  moduleKey: "mfe-generic-remote",
  version: "1.0.0",
  provider: "mfe",
  componentType: "mfe.remote",
  supportsAsyncConfig: true,
  resolveProps: (rawProps: unknown): CmsModuleProps => {
    const normalized = normalizeGenericRemoteProps(rawProps);
    log.debug("resolve_props", {
      registryKey: normalized.registryKey,
      secured: normalized.secured,
      requiredRole: normalized.requiredRole,
      requiredRoleSource: normalized.requiredRoleSource,
      legacyTopLevelRequiredRole: normalized.legacyTopLevelRequiredRole,
      hideWhenUnauthorized: normalized.hideWhenUnauthorized,
      version: normalized.version,
      channel: normalized.channel,
      manifestUrl: summarizeUrlForLog(normalized.manifestUrl),
    });
    return normalized;
  },
  mount: async (context) => {
    const moduleProps = normalizeGenericRemoteProps(context.props);
    return mountGenericRemoteModule(context, moduleProps);
  },
};
