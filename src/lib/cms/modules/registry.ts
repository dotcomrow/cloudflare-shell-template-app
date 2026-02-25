"use client";

import type { CmsModuleDefinition } from "./contract";
import { radixSelectModule } from "./radix-select";
import { radixSwitchModule } from "./radix-switch";
import { radixCheckboxModule } from "./radix-checkbox";
import { radixTabsModule } from "./radix-tabs";
import { radixAccordionModule } from "./radix-accordion";

const MODULE_REGISTRY: Record<string, CmsModuleDefinition> = {
  [radixSelectModule.moduleKey]: radixSelectModule,
  [radixSwitchModule.moduleKey]: radixSwitchModule,
  [radixCheckboxModule.moduleKey]: radixCheckboxModule,
  [radixTabsModule.moduleKey]: radixTabsModule,
  [radixAccordionModule.moduleKey]: radixAccordionModule,
};

export function getCmsModuleDefinition(moduleKey: string): CmsModuleDefinition | null {
  return MODULE_REGISTRY[moduleKey] ?? null;
}

export function listCmsModuleDefinitions(): CmsModuleDefinition[] {
  return Object.values(MODULE_REGISTRY);
}
