"use client";

import { decodeModuleProps, normalizeModuleProps } from "./contract";
import { getCmsModuleDefinition } from "./registry";

type MountedModule = {
  abortController: AbortController;
  cleanup?: () => void;
};

const mountedModules = new WeakMap<HTMLElement, MountedModule>();

function asString(value: string | undefined): string {
  return value ? value.trim() : "";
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
  return {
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
}

async function mountModuleElement(element: HTMLElement): Promise<void> {
  if (mountedModules.has(element)) {
    return;
  }

  const moduleKey = asString(element.dataset.cmsModuleKey);
  if (!moduleKey) {
    return;
  }

  const definition = getCmsModuleDefinition(moduleKey);
  if (!definition) {
    element.dataset.cmsModuleStatus = "missing-definition";
    return;
  }

  const props = normalizeModuleProps(
    definition.resolveProps
      ? definition.resolveProps(decodeModuleProps(element.dataset.cmsModuleProps))
      : decodeModuleProps(element.dataset.cmsModuleProps),
  );

  const abortController = new AbortController();
  try {
    const maybeCleanup = await definition.mount({
      element,
      moduleKey,
      props,
      signal: abortController.signal,
      environment: readEnvironment(),
    });

    if (abortController.signal.aborted) {
      if (typeof maybeCleanup === "function") {
        maybeCleanup();
      }
      return;
    }

    mountedModules.set(element, {
      abortController,
      cleanup: typeof maybeCleanup === "function" ? maybeCleanup : undefined,
    });
    element.dataset.cmsModuleStatus = "mounted";
  } catch (error) {
    element.dataset.cmsModuleStatus = "mount-failed";
    const message = error instanceof Error ? error.message : "Unknown module mount error.";
    if (process.env.NODE_ENV !== "production") {
      console.error("[cms-modules] mount_failed", { moduleKey, message });
    }
  }
}

export async function hydrateCmsModules(rootNode?: ParentNode): Promise<void> {
  const root = rootNode ?? document;
  const moduleElements = root.querySelectorAll<HTMLElement>("[data-cms-module-key]");
  await Promise.all(Array.from(moduleElements).map((element) => mountModuleElement(element)));
}

export function unmountCmsModules(rootNode?: ParentNode): void {
  const root = rootNode ?? document;
  const moduleElements = root.querySelectorAll<HTMLElement>("[data-cms-module-key]");
  moduleElements.forEach((element) => {
    const mounted = mountedModules.get(element);
    if (!mounted) {
      return;
    }
    mounted.abortController.abort();
    if (typeof mounted.cleanup === "function") {
      mounted.cleanup();
    }
    mountedModules.delete(element);
    element.dataset.cmsModuleStatus = "unmounted";
  });
}
