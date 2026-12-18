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
import type { CmsModuleDefinition, CmsModuleMountContext, CmsModuleProps } from "./contract";
import { createShellRuntimeV1 } from "./shell-runtime-v1";
import { normalizeModuleProps } from "./contract";
import {
  createClientLogger,
  summarizeUrlForLog,
} from "@lib/cms/logging";
import { registerMfeBuildInfo } from "@lib/telemetry/mfe-runtime";
import { resolveShellHttpTargetBindings } from "./shell-http-target-bindings";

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

const loadedBundleScripts = new Map<string, Promise<void>>();
const log = createClientLogger("mfe-generic-remote");
const REQUIRED_CAPABILITY_GATE_ID = "shell-required-capabilities-unavailable";
const REQUIRED_CAPABILITY_GATE_CSS = `
#${REQUIRED_CAPABILITY_GATE_ID} {
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: 100%;
  min-height: 100%;
  min-height: 100svh;
  min-height: 100dvh;
  padding: calc(1.25rem + env(safe-area-inset-top)) calc(1.25rem + env(safe-area-inset-right)) calc(1.25rem + env(safe-area-inset-bottom)) calc(1.25rem + env(safe-area-inset-left));
  overflow-y: auto;
  overscroll-behavior: contain;
  color-scheme: light dark;
  background: #f5f7fb;
  color: #0f172a;
  font-family: Inter, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-card {
  box-sizing: border-box;
  width: min(100%, 32rem);
  padding: clamp(1.5rem, 6vw, 2.25rem);
  border: 1px solid #d5dcef;
  border-radius: 1.25rem;
  background: #ffffff;
  box-shadow: 0 8px 30px rgb(15 23 42 / 0.1);
  text-align: center;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-eyebrow {
  margin: 0 0 0.5rem;
  color: #1d4ed8;
  font-size: 0.76rem;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
#${REQUIRED_CAPABILITY_GATE_ID} h1 {
  margin: 0;
  color: inherit;
  font-size: clamp(1.65rem, 7vw, 2.25rem);
  line-height: 1.12;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-message {
  margin: 1rem 0 0;
  color: #475569;
  font-size: 1rem;
  line-height: 1.6;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-list {
  display: grid;
  gap: 0.75rem;
  margin: 1.25rem 0 0;
  padding: 0;
  list-style: none;
  text-align: left;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-item {
  padding: 0.9rem 1rem;
  border: 1px solid #d5dcef;
  border-radius: 0.85rem;
  background: #f8fafc;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-item strong {
  display: block;
  color: inherit;
  font-size: 0.95rem;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-item p {
  margin: 0.35rem 0 0;
  color: #475569;
  font-size: 0.86rem;
  line-height: 1.45;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-guidance::before {
  content: "Try: ";
  font-weight: 700;
}
#${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-note {
  margin: 1.25rem 0 0;
  padding-top: 1rem;
  border-top: 1px solid #d5dcef;
  color: #64748b;
  font-size: 0.86rem;
  line-height: 1.45;
}
@media (prefers-color-scheme: dark) {
  #${REQUIRED_CAPABILITY_GATE_ID} {
    background: #070d18;
    color: #e2e8f0;
  }
  #${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-card {
    border-color: #334155;
    background: #0f172a;
    box-shadow: 0 10px 30px rgb(2 6 23 / 0.4);
  }
  #${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-eyebrow {
    color: #60a5fa;
  }
  #${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-message,
  #${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-item p,
  #${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-note {
    color: #94a3b8;
  }
  #${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-item {
    border-color: #334155;
    background: #111827;
  }
  #${REQUIRED_CAPABILITY_GATE_ID} .shell-capability-gate-note {
    border-top-color: #334155;
  }
}
`;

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

function getUnavailableRequiredCapabilities(
  manifest: ModuleManifestV1,
  runtime: ShellRuntimeV1,
): string[] {
  return manifest.capabilities
    .filter((requirement) => requirement.level === "required")
    .filter((requirement) => {
      const grant = runtime.capabilities.find((candidate) => candidate.name === requirement.name);
      return !grant || grant.available === false;
    })
    .map((requirement) => requirement.name);
}

function capabilityLabel(name: string): string {
  const labels: Record<string, string> = {
    auth: "Authentication",
    cache: "Browser cache",
    device: "Device information",
    events: "Browser events",
    graphql: "GraphQL",
    http: "HTTP requests",
    navigation: "Navigation",
    network: "Network access",
    notifications: "Browser notifications",
    operations: "Durable operations",
    realtime: "Real-time updates",
    storage: "Browser storage",
    sync: "Background synchronization",
    telemetry: "Telemetry",
    toasts: "In-app messages",
    updates: "Application updates",
  };
  return labels[name] ?? name.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function capabilityGuidance(name: string, reason: string): string {
  if (name === "notifications") {
    return "Install the app as a PWA if your platform requires it, enable notifications for the site, or use a browser that supports notifications.";
  }
  if (name === "cache") {
    return "Use a current browser with Cache Storage enabled. Exit private browsing or allow site data if those settings are blocking it.";
  }
  if (name === "storage" || name === "sync") {
    return "Use a current browser with IndexedDB enabled. Exit private browsing or allow site data if those settings are blocking it.";
  }
  if (name === "updates") {
    return "Use the secure HTTPS site in a browser with service-worker support, and disable settings that block service workers.";
  }
  if (name === "network") {
    return "Reconnect to the network, then reload the app.";
  }
  if (name === "realtime") {
    return reason.includes("does not declare")
      ? "An administrator must update this module's real-time capability configuration."
      : "Use a current browser and ensure network or security tools are not blocking real-time connections.";
  }
  if (name === "operations") {
    return "An administrator must configure the module's durable-operation ingress and allowed operations.";
  }
  return "Reload in a current browser. If the capability remains unavailable, use another supported browser or contact an administrator.";
}

function mountRequiredCapabilityGate(
  manifest: ModuleManifestV1,
  runtime: ShellRuntimeV1,
  unavailableCapabilities: string[],
): () => void {
  document.getElementById(REQUIRED_CAPABILITY_GATE_ID)?.remove();

  const gate = document.createElement("section");
  gate.id = REQUIRED_CAPABILITY_GATE_ID;
  gate.setAttribute("role", "alert");
  gate.setAttribute("aria-labelledby", `${REQUIRED_CAPABILITY_GATE_ID}-title`);
  gate.setAttribute("aria-describedby", `${REQUIRED_CAPABILITY_GATE_ID}-message`);

  const card = document.createElement("div");
  card.className = "shell-capability-gate-card";

  const eyebrow = document.createElement("p");
  eyebrow.className = "shell-capability-gate-eyebrow";
  eyebrow.textContent = "Compatibility issue";

  const title = document.createElement("h1");
  title.id = `${REQUIRED_CAPABILITY_GATE_ID}-title`;
  title.textContent = "Required features are unavailable";

  const message = document.createElement("p");
  message.id = `${REQUIRED_CAPABILITY_GATE_ID}-message`;
  message.className = "shell-capability-gate-message";
  message.textContent = "This app cannot start because this browser session does not provide every capability the app requires.";

  const capabilityList = document.createElement("ul");
  capabilityList.className = "shell-capability-gate-list";
  for (const name of unavailableCapabilities) {
    const grant = runtime.capabilities.find((candidate) => candidate.name === name);
    const reason = grant?.reason || "The shell did not provide this required capability.";
    const item = document.createElement("li");
    item.className = "shell-capability-gate-item";
    const label = document.createElement("strong");
    label.textContent = capabilityLabel(name);
    const reasonNode = document.createElement("p");
    reasonNode.textContent = reason;
    const guidance = document.createElement("p");
    guidance.className = "shell-capability-gate-guidance";
    guidance.textContent = capabilityGuidance(name, reason);
    item.appendChild(label);
    item.appendChild(reasonNode);
    item.appendChild(guidance);
    capabilityList.appendChild(item);
  }

  const note = document.createElement("p");
  note.className = "shell-capability-gate-note";
  note.textContent = "If the suggested steps do not restore these features, this browser or platform is not compatible with this app.";

  card.appendChild(eyebrow);
  card.appendChild(title);
  card.appendChild(message);
  card.appendChild(capabilityList);
  card.appendChild(note);
  gate.appendChild(card);
  document.body.appendChild(gate);

  log.warn("required_capabilities_unavailable", {
    moduleKey: manifest.identity.moduleKey,
    moduleVersion: manifest.identity.version,
    missingCapabilities: unavailableCapabilities,
  });

  return () => {
    gate.remove();
  };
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

type ModuleScriptPolicy = { createScriptURL(value: string, origins: readonly string[]): unknown };
let moduleScriptPolicy: ModuleScriptPolicy | undefined;

function trustRemoteBundleUrl(value: string, origins: readonly string[]): string {
  const validate = (candidate: string, allowedOrigins: readonly string[]) => {
    const url = new URL(candidate, location.origin);
    const sameOrigin = url.origin === location.origin;
    const validProtocol = url.protocol === "https:" || (sameOrigin && url.protocol === "http:");
    const validOrigin = sameOrigin ? url.pathname.startsWith("/assets/modules/") : allowedOrigins.includes(url.origin);
    if (!validProtocol || !validOrigin || url.username || url.password || url.hash) {
      throw new TypeError("Remote bundle URL is outside its configured module registry.");
    }
    return url.href;
  };
  const shellWindow = window as Window & {
    __SUNCOAST_TRUSTED_TYPES_ENABLED__?: boolean;
    trustedTypes?: { createPolicy(name: string, rules: { createScriptURL: typeof validate }): ModuleScriptPolicy };
  };
  if (!shellWindow.__SUNCOAST_TRUSTED_TYPES_ENABLED__) return value;
  const factory = shellWindow.trustedTypes;
  if (!factory) return validate(value, origins);
  moduleScriptPolicy ??= factory.createPolicy("suncoast-module", { createScriptURL: validate });
  // The browser accepts TrustedScriptURL here. The DOM declaration still expects a string.
  return moduleScriptPolicy.createScriptURL(value, origins) as string;
}

function ensureRemoteScriptLoaded(bundleUrl: string, origins: readonly string[]): Promise<void> {
  const normalizedUrl = bundleUrl.trim();
  if (!normalizedUrl) {
    return Promise.reject(new Error("Remote bundle URL is missing."));
  }

  const scriptUrl = trustRemoteBundleUrl(normalizedUrl, origins);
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
    script.src = scriptUrl;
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

function resolveRegistryBaseUrl(props: GenericRemoteProps): string {
  const explicitRegistryUrl = props.registryUrl.replace(/\/+$/g, "");
  if (explicitRegistryUrl) {
    return explicitRegistryUrl;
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

  const authSnapshot = context.contractRuntime.services.auth.getSnapshot();
  const authSummary = {
    status: authSnapshot?.status ?? "unavailable",
    roleCount: authSnapshot?.roles.length ?? 0,
    permissionCount: authSnapshot?.permissions.length ?? 0,
  };

  if (authSnapshot.status !== "authenticated") {
    log.warn("module_access_denied_not_authenticated", {
      registryKey: moduleProps.registryKey,
      auth: authSummary,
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

  const normalizedRequiredRole = requiredRole.toLowerCase();
  const hasRequiredRole = authSnapshot.roles.some(
    (role) => role.trim().toLowerCase() === normalizedRequiredRole,
  );
  if (!hasRequiredRole) {
    log.warn("module_access_denied_missing_role", {
      registryKey: moduleProps.registryKey,
      requiredRole,
      requiredRoleSource: moduleProps.requiredRoleSource,
      hideWhenUnauthorized: moduleProps.hideWhenUnauthorized,
      auth: authSummary,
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
    context.element.replaceChildren();
    log.info("module_access_denied_hidden", {
      moduleKey: context.moduleKey,
    });
    return;
  }
  context.element.hidden = false;
  const section = document.createElement("section");
  section.className = "cms-module-access-denied";
  section.setAttribute("role", "status");
  section.setAttribute("aria-live", "polite");
  const title = document.createElement("h3");
  title.className = "cms-module-access-denied__title";
  title.textContent = "Access Restricted";
  const description = document.createElement("p");
  description.className = "cms-module-access-denied__message";
  description.textContent = message;
  section.appendChild(title);
  section.appendChild(description);
  context.element.replaceChildren(section);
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

const SHELL_RESERVED_HTTP_TARGETS = new Set([
  "shell",
  "platform-graphql",
  "module-registry",
  "auth-gateway",
]);

function createRemoteContractRuntime(
  context: CmsModuleMountContext,
  moduleProps: GenericRemoteProps,
  moduleVersion: string,
  manifest?: ModuleManifestV1,
): ShellRuntimeV1 {
  const syncPolicy = manifest?.capabilities.find((capability) => capability.name === "sync")?.configuration;
  const operationsPolicy = manifest?.capabilities.find((capability) => capability.name === "operations")?.configuration;
  const realtimePolicy = manifest?.capabilities.find((capability) => capability.name === "realtime")?.configuration;
  const httpConfiguration = manifest?.capabilities.find((capability) => capability.name === "http")?.configuration;
  const declaredHttp = resolveShellHttpTargetBindings(httpConfiguration, SHELL_RESERVED_HTTP_TARGETS);
  const targets: Record<string, string> = {
    "module-registry": resolveRegistryBaseUrl(moduleProps),
    ...declaredHttp.targets,
  };
  return createShellRuntimeV1({
    moduleKey: moduleProps.registryKey,
    moduleVersion,
    instanceId: `${context.contractRuntime.module.instanceId}:${moduleProps.registryKey}`,
    signal: context.signal,
    environment: context.environment,
    targets,
    targetCredentialModes: declaredHttp.credentialModes,
    ...(syncPolicy ? { syncPolicy } : {}),
    ...(operationsPolicy ? { operationsPolicy } : {}),
    ...(realtimePolicy ? { realtimePolicy } : {}),
  });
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
  const validation = validateModuleManifest(definition.manifest);
  if (!validation.valid || !validation.value) {
    log.warn("contract_definition_manifest_invalid", {
      moduleKey: manifest.identity.moduleKey,
      bundleGlobal,
      exportName: manifest.execution.exportName,
      issues: validation.issues.map((issue) => `${issue.path}:${issue.code}`),
    });
    return null;
  }
  return {
    ...(definition as ModuleDefinitionV1),
    manifest: validation.value,
  };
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

  const unavailable = getUnavailableRequiredCapabilities(manifest, runtime);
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
  if (definition.manifest.identity.version !== publishedManifest.identity.version) {
    throw new Error(
      `Contract definition version '${definition.manifest.identity.version}' does not match published version '${publishedManifest.identity.version}'.`,
    );
  }

  registerMfeBuildInfo({
    moduleKey: definition.manifest.identity.moduleKey,
    moduleVersion: definition.manifest.identity.version,
    buildVersion: definition.manifest.identity.buildId,
  });

  const runtime = createRemoteContractRuntime(
    context,
    moduleProps,
    publishedManifest.identity.version,
    publishedManifest,
  );
  if (!isContractVersionCompatible(runtime.contract.version, publishedManifest.contract.supported)) {
    assertContractRuntimeRequirements(publishedManifest, runtime);
  }
  const unavailableCapabilities = getUnavailableRequiredCapabilities(publishedManifest, runtime);
  if (unavailableCapabilities.length > 0) {
    return mountRequiredCapabilityGate(publishedManifest, runtime, unavailableCapabilities);
  }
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
  if (!contractManifest) {
    log.error("contract_manifest_required", {
      registryKey,
      manifestUrl: summarizeUrlForLog(remoteAssets.manifestUrl),
    });
    throw new Error(
      `Remote module '${registryKey}' does not provide a valid @dotcomrow/shell-contract manifest.`,
    );
  }
  if (contractManifest.identity.moduleKey !== registryKey) {
    throw new Error(
      `Published contract module key '${contractManifest.identity.moduleKey}' does not match registry key '${registryKey}'.`,
    );
  }
  log.info("module_bundle_resolved", {
    registryKey,
    bundleUrl: summarizeUrlForLog(bundleUrl),
    manifestUrl: summarizeUrlForLog(remoteAssets.manifestUrl),
    hasContractManifest: true,
    contractNativeEligible: true,
  });
  const registryUrl = resolveRegistryBaseUrl(moduleProps);
  const origins = registryUrl ? [new URL(registryUrl, location.origin).origin] : [];
  if (moduleProps.preload) log.debug("module_bundle_preload_started", { registryKey });
  await ensureRemoteScriptLoaded(bundleUrl, origins);
  log.info("module_bundle_loaded", { registryKey });

  if (context.signal.aborted) {
    log.warn("module_mount_aborted", { registryKey });
    return;
  }

  const remoteProps = buildRemoteModuleProps(moduleProps);
  try {
    return await mountContractRemoteModule(context, moduleProps, remoteProps, contractManifest);
  } catch (error) {
    log.error("contract_native_mount_failed", {
      registryKey,
      moduleVersion: contractManifest.identity.version,
      fallbackAllowed: false,
      message: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

export const mfeGenericRemoteModule: CmsModuleDefinition = {
  moduleKey: "mfe-generic-remote",
  version: "1.0.0",
  provider: "mfe",
  componentType: "mfe.remote",
  supportsAsyncConfig: true,
  getStyles: () => [{ kind: "inline", css: REQUIRED_CAPABILITY_GATE_CSS }],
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
