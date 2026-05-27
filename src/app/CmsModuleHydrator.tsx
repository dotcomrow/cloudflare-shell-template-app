"use client";

import { useEffect } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import { hydrateCmsModules, unmountCmsModules } from "@lib/cms/modules/runtime";
import { createClientLogger, summarizeAuthStateForLog } from "@lib/cms/logging";

const log = createClientLogger("cms-module-hydrator");

export default function CmsModuleHydrator() {
  useEffect(() => {
    const auth = ensureSuncoastAuth();
    log.info("hydrator_started", {
      state: summarizeAuthStateForLog(auth.getState() as unknown as Record<string, unknown>),
    });
    void hydrateCmsModules();
    return () => {
      log.info("hydrator_stopped");
      unmountCmsModules();
    };
  }, []);

  return null;
}
