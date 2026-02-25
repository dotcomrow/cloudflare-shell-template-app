"use client";

import type { CmsModuleDefinition } from "./contract";
import { radixSelectModule } from "./radix-select";

const MODULE_REGISTRY: Record<string, CmsModuleDefinition> = {
  [radixSelectModule.moduleKey]: radixSelectModule,
};

export function getCmsModuleDefinition(moduleKey: string): CmsModuleDefinition | null {
  return MODULE_REGISTRY[moduleKey] ?? null;
}

export function listCmsModuleDefinitions(): CmsModuleDefinition[] {
  return Object.values(MODULE_REGISTRY);
}
