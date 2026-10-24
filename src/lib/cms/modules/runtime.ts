"use client";

import { decodeModuleProps, normalizeModuleProps } from "./contract";
import type { CmsModuleDefinition, CmsModuleStyleSpec } from "./contract";
import { getCmsModuleDefinition } from "./registry";
import { readClientCspNonce } from "@lib/csp/nonce";
import { createClientLogger, summarizeAuthStateForLog } from "@lib/cms/logging";
import { createShellRuntimeV1 } from "./shell-runtime-v1";

type MountedModule = {
  abortController: AbortController;
  cleanup?: () => void;
  styleKeys: string[];
};

type StyleContainer = Document | ShadowRoot | HTMLHeadElement;
type ModuleStyleRecord = {
  node: HTMLStyleElement | HTMLLinkElement;
  refCount: number;
};
type ModuleRumErrorApi = {
  addError?: (error: unknown, context?: Record<string, unknown>) => void;
};
type WindowWithModuleTelemetry = Window & {
  OO_RUM?: ModuleRumErrorApi;
  O2Rum?: ModuleRumErrorApi;
  OpenObserve?: ModuleRumErrorApi;
  Openobserve?: ModuleRumErrorApi;
  __SUNCOAST_REPORT_MFE_ERROR__?: (error: unknown, context?: Record<string, unknown>) => void;
  openobserveRum?: ModuleRumErrorApi;
};

const mountedModules = new WeakMap<HTMLElement, MountedModule>();
const log = createClientLogger("cms-modules-runtime");
let hasLoggedEnvironmentSnapshot = false;
const moduleStyleRegistry = new Map<string, ModuleStyleRecord>();
const styleContainerIds = new WeakMap<object, string>();
let styleContainerCounter = 0;
let cachedStyleNonce: string | null | undefined;

function asStyleContainer(element: HTMLElement): StyleContainer {
  const root = element.getRootNode();
  if (root instanceof ShadowRoot) {
    return root;
  }

  return document.head ?? (document.documentElement as HTMLHtmlElement) ?? document;
}

function appendStyleNode(container: StyleContainer, node: HTMLStyleElement | HTMLLinkElement): void {
  (container as ParentNode).appendChild(node);
}

function getStyleNonce(): string | null {
  if (cachedStyleNonce !== undefined) {
    return cachedStyleNonce;
  }

  const clientNonce = readClientCspNonce();
  if (clientNonce) {
    cachedStyleNonce = clientNonce;
    return cachedStyleNonce;
  }

  const scriptWithNonce = Array.from(document.querySelectorAll("script")).find((candidate) => {
    const script = candidate as HTMLScriptElement;
    return Boolean(script.nonce);
  });
  if (scriptWithNonce && scriptWithNonce.nonce) {
    cachedStyleNonce = scriptWithNonce.nonce;
    return cachedStyleNonce;
  }

  const metaWithNonce = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]');
  if (metaWithNonce?.content) {
    cachedStyleNonce = metaWithNonce.content.trim();
    return cachedStyleNonce;
  }

  cachedStyleNonce = null;
  return null;
}

function applyStyleNonce(node: HTMLStyleElement): void {
  const nonce = getStyleNonce();
  if (nonce) {
    node.nonce = nonce;
    return;
  }

  log.warn("module_styles_nonce_missing", {
    container: getStyleContainerId(document.head ?? (document as unknown as StyleContainer)),
  });
}

function getStyleContainerId(container: StyleContainer): string {
  if (container === document) {
    return "document";
  }
  const id = styleContainerIds.get(container);
  if (id) {
    return id;
  }
  const next = `shadow-root-${++styleContainerCounter}`;
  styleContainerIds.set(container, next);
  return next;
}

function hashString(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}

function normalizeStyleSpec(value: unknown): CmsModuleStyleSpec | null {
  if (typeof value === "string") {
    const candidate = asString(value);
    if (!candidate) {
      return null;
    }
    const looksLikeUrl = /^(https?:\/\/|\/|\.\.\/|\.\.?|\.\/|[^{}\n]*\.css\b)/i.test(candidate);
    return looksLikeUrl ? { kind: "url", url: candidate } : { kind: "inline", css: candidate };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const kind = asString(candidate.kind).toLowerCase();
  const media = asString(candidate.media);
  if (kind === "url") {
    const href = asString(candidate.url);
    if (!href) {
      return null;
    }
    return media ? { kind: "url", url: href, media } : { kind: "url", url: href };
  }
  const css = asString(candidate.css);
  if (css) {
    return media ? { kind: "inline", css, media } : { kind: "inline", css };
  }
  const valueString = asString(candidate.value);
  if (valueString) {
    return media ? { kind: "inline", css: valueString, media } : { kind: "inline", css: valueString };
  }
  const href = asString(candidate.href);
  if (href) {
    return media ? { kind: "url", url: href, media } : { kind: "url", url: href };
  }
  return null;
}

function normalizeStyleSpecs(rawValue: unknown): CmsModuleStyleSpec[] {
  if (!Array.isArray(rawValue)) {
    return [];
  }
  return rawValue
    .map(normalizeStyleSpec)
    .filter((entry): entry is CmsModuleStyleSpec => {
      if (entry === null) {
        return false;
      }
      if (entry.kind === "inline") {
        return Boolean(entry.css);
      }
      return Boolean(entry.url);
    });
}

function summarizeStyleSpec(spec: CmsModuleStyleSpec): string {
  return spec.kind === "inline" ? `inline:${hashString(spec.css || "")}` : `url:${spec.url || ""}`;
}

function stableStyleKey(
  container: StyleContainer,
  moduleKey: string,
  version: string,
  spec: CmsModuleStyleSpec,
  index: number,
): string {
  const containerId = getStyleContainerId(container);
  const payload = spec.kind === "inline" ? spec.css || "" : spec.url || "";
  return `${containerId}::${moduleKey}@${version}::${spec.kind}::${index}::${hashString(payload)}`;
}

function findStyleNodeByKey(
  container: StyleContainer,
  styleKey: string,
): HTMLStyleElement | HTMLLinkElement | null {
  const byAttribute = container.querySelector<HTMLStyleElement | HTMLLinkElement>(
    `[data-cms-module-style-key="${styleKey}"]`,
  );
  return byAttribute ?? null;
}

function ensureStyleNodeInjected(
  container: StyleContainer,
  styleKey: string,
  spec: CmsModuleStyleSpec,
): void {
  const existingNode = moduleStyleRegistry.get(styleKey)?.node;
  if (existingNode?.isConnected) {
    log.debug("style_injection_skipped_existing_node", { styleKey });
    return;
  }

  const inDomNode = findStyleNodeByKey(container, styleKey);
  if (inDomNode?.isConnected) {
    const existingRecord = moduleStyleRegistry.get(styleKey);
    if (existingRecord) {
      existingRecord.refCount += 1;
    } else {
      moduleStyleRegistry.set(styleKey, {
        node: inDomNode,
        refCount: 1,
      });
    }
    return;
  }

  if (spec.kind === "inline") {
    const styleNode = document.createElement("style");
    styleNode.dataset.cmsModuleStyleKey = styleKey;
    if (spec.media) {
      styleNode.media = spec.media;
    }
    applyStyleNonce(styleNode);
    styleNode.textContent = spec.css || "";
    appendStyleNode(container, styleNode);
    moduleStyleRegistry.set(styleKey, { node: styleNode, refCount: 1 });
    log.debug("style_injected_inline", {
      styleKey,
      kind: spec.kind,
      media: spec.media || "",
      preview: summarizeStyleSpec(spec).slice(0, 110),
      container: getStyleContainerId(container),
    });
    return;
  }

  const linkNode = document.createElement("link");
  linkNode.rel = "stylesheet";
  linkNode.dataset.cmsModuleStyleKey = styleKey;
  if (spec.media) {
    linkNode.media = spec.media;
  }
  linkNode.href = spec.url || "";
  appendStyleNode(container, linkNode);
  moduleStyleRegistry.set(styleKey, { node: linkNode, refCount: 1 });
  log.debug("style_injected_url", {
    styleKey,
    kind: spec.kind,
    media: spec.media || "",
    href: spec.url || "",
    container: getStyleContainerId(container),
  });
}

function loadModuleStyleSpecs(
  element: HTMLElement,
  moduleKey: string,
  version: string,
  specs: CmsModuleStyleSpec[],
): string[] {
  const container = asStyleContainer(element);
  const styleKeys: string[] = [];
  specs.forEach((spec, index) => {
    const styleKey = stableStyleKey(container, moduleKey, version, spec, index);
    const existingRecord = moduleStyleRegistry.get(styleKey);
    if (existingRecord) {
      existingRecord.refCount += 1;
      log.debug("style_refcount_incremented", {
        styleKey,
        moduleKey,
        version,
        count: existingRecord.refCount,
      });
      return styleKeys.push(styleKey);
    }

    ensureStyleNodeInjected(container, styleKey, spec);
    const afterInsert = moduleStyleRegistry.get(styleKey);
    if (afterInsert) {
      styleKeys.push(styleKey);
    }
  });
  return styleKeys;
}

function safeCallStyleGetter(definition: unknown, receiver: unknown): CmsModuleStyleSpec[] {
  if (typeof definition !== "function") {
    return [];
  }
  try {
    const styles = definition.call(receiver);
    return normalizeStyleSpecs(styles);
  } catch (error) {
    log.warn("style_getter_failed", {
      error:
        error instanceof Error
          ? { name: error.name, message: error.message }
          : { message: String(error) },
    });
    return [];
  }
}

export function ensureModuleStyles(
  element: HTMLElement,
  definition: CmsModuleDefinition,
): string[] {
  if (!definition.getStyles) {
    log.debug("module_styles_disabled_no_getter", {
      moduleKey: definition.moduleKey,
      componentType: definition.componentType,
      provider: definition.provider,
      version: definition.version,
    });
    return [];
  }
  const styleSpecs = safeCallStyleGetter(definition.getStyles, definition);
  if (styleSpecs.length === 0) {
    log.debug("module_styles_none", {
      moduleKey: definition.moduleKey,
      componentType: definition.componentType,
      provider: definition.provider,
      version: definition.version,
    });
    return [];
  }
  log.info("module_styles_apply", {
    moduleKey: definition.moduleKey,
    version: definition.version,
    count: styleSpecs.length,
    kinds: styleSpecs.map((item) => item.kind),
    provider: definition.provider,
    componentType: definition.componentType,
  });
  return loadModuleStyleSpecs(element, definition.moduleKey, definition.version, styleSpecs);
}

export function releaseModuleStyles(styleKeys: string[]): void {
  for (const styleKey of styleKeys) {
    const record = moduleStyleRegistry.get(styleKey);
    if (!record) {
      continue;
    }
    record.refCount -= 1;
    if (record.refCount > 0) {
      log.debug("module_style_release_refcount_decremented", {
        styleKey,
        count: record.refCount,
      });
      continue;
    }
    if (record.node.isConnected) {
      record.node.remove();
    }
    moduleStyleRegistry.delete(styleKey);
    log.debug("module_style_release_removed_node", {
      styleKey,
    });
  }
}

function asString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim();
}

function getOrCreateModuleInstanceId(element: HTMLElement, moduleKey: string): string {
  const existing = asString(element.dataset.shellModuleInstanceId);
  if (existing) {
    return existing;
  }
  const generated = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${moduleKey}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
  element.dataset.shellModuleInstanceId = generated;
  return generated;
}

function firstStringProp(source: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = asString(source[key]);
    if (value) {
      return value;
    }
  }
  return "";
}

function findRumErrorApi(): ModuleRumErrorApi | null {
  const win = window as WindowWithModuleTelemetry;
  const candidates: ModuleRumErrorApi[] = [
    win.openobserveRum ?? {},
    win.O2Rum ?? {},
    win.OpenObserve ?? {},
    win.Openobserve ?? {},
    win.OO_RUM ?? {},
  ];
  return candidates.find((candidate) => typeof candidate.addError === "function") ?? null;
}

function reportShellModuleError(
  error: unknown,
  moduleKey: string,
  phase: string,
  details: Record<string, unknown>,
): void {
  const api = findRumErrorApi();
  if (!api || typeof api.addError !== "function") {
    return;
  }
  try {
    api.addError(error, {
      ...details,
      cms_module_key: moduleKey,
      moduleKey,
      phase,
      source: "cms-module-runtime",
    });
  } catch {
    log.warn("mount_error_rum_report_failed", { moduleKey, phase });
  }
}

function reportModuleMountError(
  error: unknown,
  moduleKey: string,
  props: Record<string, unknown>,
  details: Record<string, unknown>,
): void {
  const remoteModuleKey =
    moduleKey === "mfe-generic-remote"
      ? firstStringProp(props, ["registryKey", "registry_key", "moduleKey", "module_key"])
      : "";
  if (remoteModuleKey) {
    const reporter = (window as WindowWithModuleTelemetry).__SUNCOAST_REPORT_MFE_ERROR__;
    if (typeof reporter === "function") {
      try {
        reporter(error, {
          ...details,
          cms_module_key: moduleKey,
          moduleKey: remoteModuleKey,
          moduleVersion: firstStringProp(props, ["version", "moduleVersion", "module_version"]),
          phase: "mount",
          source: "cms-module-runtime",
        });
        return;
      } catch {
        log.warn("mount_error_mfe_report_failed", { moduleKey, remoteModuleKey });
      }
    }
  }

  reportShellModuleError(error, moduleKey, "mount", details);
}

function asBoolean(value: unknown): boolean {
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
  return false;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function safeCallString(value: unknown, receiver: unknown): string {
  if (typeof value !== "function") {
    return "";
  }
  try {
    return asString(value.call(receiver) as string | undefined);
  } catch {
    return "";
  }
}

function safeCallBoolean(value: unknown, receiver: unknown): boolean {
  if (typeof value !== "function") {
    return false;
  }
  try {
    return asBoolean(value.call(receiver));
  } catch {
    return false;
  }
}

type RuntimeGraphqlConfig = {
  httpUrl?: string;
  wsUrl?: string;
  authToken?: string;
};

type RuntimeAuthConfig = {
  isAuthenticated?: boolean;
  accessToken?: string;
  idToken?: string;
  refreshToken?: string;
  expiresAt?: number | null;
  profile?: Record<string, unknown> | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function readGraphqlFromRuntimeGlobal(): RuntimeGraphqlConfig {
  if (typeof window === "undefined") {
    return {};
  }

  const runtime = asRecord(
    (window as Window & { __SUNCOAST_RUNTIME__?: unknown }).__SUNCOAST_RUNTIME__,
  );
  const graphql = asRecord(runtime.graphql);

  return {
    httpUrl: asString(typeof graphql.httpUrl === "string" ? graphql.httpUrl : undefined),
    wsUrl: asString(typeof graphql.wsUrl === "string" ? graphql.wsUrl : undefined),
    authToken: asString(typeof graphql.authToken === "string" ? graphql.authToken : undefined),
  };
}

function readAuthFromRuntimeGlobal(): RuntimeAuthConfig {
  if (typeof window === "undefined") {
    return {};
  }

  const runtime = asRecord(
    (window as Window & { __SUNCOAST_RUNTIME__?: unknown }).__SUNCOAST_RUNTIME__,
  );
  const runtimeAuth = asRecord(runtime.auth);
  const globalAuth = asRecord((window as Window & { __SUNCOAST_AUTH__?: unknown }).__SUNCOAST_AUTH__);

  const globalProfile = asRecord(globalAuth.profile);
  const runtimeProfile = asRecord(runtimeAuth.profile);
  const profile = Object.keys(runtimeProfile).length > 0
    ? runtimeProfile
    : (Object.keys(globalProfile).length > 0 ? globalProfile : null);

  const globalGetAccessToken = globalAuth.getAccessToken;
  const globalGetIdToken = globalAuth.getIdToken;
  const globalGetRefreshToken = globalAuth.getRefreshToken;
  const globalIsLoggedIn = globalAuth.isLoggedIn;

  const accessToken =
    asString(typeof runtimeAuth.accessToken === "string" ? runtimeAuth.accessToken : undefined)
    || asString(typeof globalAuth.accessToken === "string" ? globalAuth.accessToken : undefined)
    || safeCallString(globalGetAccessToken, globalAuth);
  const idToken =
    asString(typeof runtimeAuth.idToken === "string" ? runtimeAuth.idToken : undefined)
    || safeCallString(globalGetIdToken, globalAuth);
  const refreshToken =
    asString(typeof runtimeAuth.refreshToken === "string" ? runtimeAuth.refreshToken : undefined)
    || safeCallString(globalGetRefreshToken, globalAuth);
  const isAuthenticated =
    asBoolean(runtimeAuth.isLoggedIn) ||
    asBoolean(runtimeAuth.isAuthenticated) ||
    safeCallBoolean(globalIsLoggedIn, globalAuth) ||
    asBoolean(globalIsLoggedIn);

  return {
    isAuthenticated: isAuthenticated || Boolean(accessToken),
    accessToken: accessToken || undefined,
    idToken: idToken || undefined,
    refreshToken: refreshToken || undefined,
    expiresAt: asNumber(runtimeAuth.expiresAt),
    profile: profile ? profile : null,
  };
}

function readEnvironment() {
  const cmsRoot = document.getElementById("cms-root");
  const globalGraphql = readGraphqlFromRuntimeGlobal();
  const globalAuth = readAuthFromRuntimeGlobal();
  const environment = {
    cacheKey: asString(cmsRoot?.dataset.cacheKey),
    contentHash: asString(cmsRoot?.dataset.contentHash),
    source: asString(cmsRoot?.dataset.source),
    graphql: {
      httpUrl: asString(cmsRoot?.dataset.graphqlHttpUrl) || globalGraphql.httpUrl,
      wsUrl: asString(cmsRoot?.dataset.graphqlWsUrl) || globalGraphql.wsUrl,
      authToken:
        asString(cmsRoot?.dataset.graphqlAuthToken) || globalGraphql.authToken,
    },
    auth: {
      isAuthenticated: globalAuth.isAuthenticated,
      accessToken: globalAuth.accessToken,
      idToken: globalAuth.idToken,
      refreshToken: globalAuth.refreshToken,
      expiresAt: globalAuth.expiresAt,
      profile: globalAuth.profile ?? null,
    },
  };
  if (!hasLoggedEnvironmentSnapshot) {
    hasLoggedEnvironmentSnapshot = true;
    log.info("environment_snapshot", {
      cacheKey: environment.cacheKey,
      contentHash: environment.contentHash,
      source: environment.source,
      graphql: {
        hasHttpUrl: Boolean(environment.graphql.httpUrl),
        hasWsUrl: Boolean(environment.graphql.wsUrl),
        hasAuthToken: Boolean(environment.graphql.authToken),
      },
      auth: summarizeAuthStateForLog(environment.auth as unknown as Record<string, unknown>),
    });
  }
  return environment;
}

async function mountModuleElement(element: HTMLElement): Promise<void> {
  if (mountedModules.has(element)) {
    log.debug("mount_skipped_already_mounted");
    return;
  }

  const moduleKey = asString(element.dataset.cmsModuleKey);
  if (!moduleKey) {
    log.warn("mount_skipped_missing_module_key");
    return;
  }

  const definition = getCmsModuleDefinition(moduleKey);
  if (!definition) {
    element.dataset.cmsModuleStatus = "missing-definition";
    log.error("mount_failed_missing_definition", { moduleKey });
    return;
  }

  const props = normalizeModuleProps(
    definition.resolveProps
      ? definition.resolveProps(decodeModuleProps(element.dataset.cmsModuleProps))
      : decodeModuleProps(element.dataset.cmsModuleProps),
  );

  const abortController = new AbortController();
  const environment = readEnvironment();
  const contractRuntime = createShellRuntimeV1({
    moduleKey,
    moduleVersion: definition.version,
    instanceId: getOrCreateModuleInstanceId(element, moduleKey),
    signal: abortController.signal,
    environment,
  });
  const styleKeys = ensureModuleStyles(element, definition);
  log.info("mount_start", {
    moduleKey,
    componentType: definition.componentType,
    provider: definition.provider,
  });
  try {
    const maybeCleanup = await definition.mount({
      element,
      moduleKey,
      props,
      signal: abortController.signal,
      environment,
      contractRuntime,
    });

    if (abortController.signal.aborted) {
      if (typeof maybeCleanup === "function") {
        maybeCleanup();
      }
      releaseModuleStyles(styleKeys);
      log.warn("mount_aborted_before_complete", { moduleKey });
      return;
    }

    mountedModules.set(element, {
      abortController,
      cleanup: typeof maybeCleanup === "function" ? maybeCleanup : undefined,
      styleKeys,
    });
    element.dataset.cmsModuleStatus = "mounted";
    log.info("mount_success", { moduleKey });
  } catch (error) {
    element.dataset.cmsModuleStatus = "mount-failed";
    releaseModuleStyles(styleKeys);
    const message = error instanceof Error ? error.message : "Unknown module mount error.";
    if (process.env.NODE_ENV !== "production") {
      console.error("[cms-modules] mount_failed", { moduleKey, message });
    }
    log.error("mount_failed", { moduleKey, message });
    const cmsRoot = document.getElementById("cms-root");
    reportModuleMountError(error, moduleKey, props, {
      cacheKey: cmsRoot?.dataset.cacheKey ?? "",
      cmsSlug: cmsRoot?.dataset.cmsSlug ?? "",
      contentHash: cmsRoot?.dataset.contentHash ?? "",
      message,
      releaseChannel: cmsRoot?.dataset.releaseChannel ?? "",
      shellBuildVersion: cmsRoot?.dataset.shellBuildVersion ?? "",
    });
  }
}

export async function hydrateCmsModules(rootNode?: ParentNode): Promise<void> {
  const root = rootNode ?? document;
  const moduleElements = root.querySelectorAll<HTMLElement>("[data-cms-module-key]");
  log.info("hydrate_start", { moduleCount: moduleElements.length });
  await Promise.all(Array.from(moduleElements).map((element) => mountModuleElement(element)));
  log.info("hydrate_complete", { moduleCount: moduleElements.length });
}

export function unmountCmsModules(rootNode?: ParentNode): void {
  const root = rootNode ?? document;
  const moduleElements = root.querySelectorAll<HTMLElement>("[data-cms-module-key]");
  log.info("unmount_start", { moduleCount: moduleElements.length });
  moduleElements.forEach((element) => {
    const mounted = mountedModules.get(element);
    if (!mounted) {
      return;
    }
    mounted.abortController.abort();
    if (typeof mounted.cleanup === "function") {
      mounted.cleanup();
    }
    releaseModuleStyles(mounted.styleKeys);
    mountedModules.delete(element);
    element.dataset.cmsModuleStatus = "unmounted";
  });
  log.info("unmount_complete");
}
