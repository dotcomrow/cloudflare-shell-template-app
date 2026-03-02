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

function readEnvironment() {
  const cmsRoot = document.getElementById("cms-root");
  return {
    cacheKey: asString(cmsRoot?.dataset.cacheKey),
    contentHash: asString(cmsRoot?.dataset.contentHash),
    source: asString(cmsRoot?.dataset.source),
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
