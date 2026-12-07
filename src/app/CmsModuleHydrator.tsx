"use client";

import { useEffect } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import { hydrateCmsModules, unmountCmsModules } from "@lib/cms/modules/runtime";
import { createClientLogger, summarizeAuthStateForLog } from "@lib/cms/logging";
import {
  SHELL_ACCESS_STATE_ATTRIBUTE,
  accessReadyForHydration,
  setShellModulesState,
} from "./startupReadiness";

const log = createClientLogger("cms-module-hydrator");

export default function CmsModuleHydrator({
  waitForAccess = false,
}: {
  waitForAccess?: boolean;
}) {
  useEffect(() => {
    const auth = ensureSuncoastAuth();
    log.info("hydrator_started", {
      state: summarizeAuthStateForLog(auth.getState() as unknown as Record<string, unknown>),
    });
    let active = true;
    let hydrationStarted = false;
    let accessObserver: MutationObserver | null = null;

    const hydrate = () => {
      if (!active || hydrationStarted) return;
      hydrationStarted = true;
      setShellModulesState("loading");
      void hydrateCmsModules().then(() => {
        if (active) setShellModulesState("ready");
      });
    };

    if (accessReadyForHydration(
      waitForAccess,
      document.documentElement.getAttribute(SHELL_ACCESS_STATE_ATTRIBUTE),
    )) {
      hydrate();
    } else {
      setShellModulesState("waiting-access");
      accessObserver = new MutationObserver(() => {
        if (accessReadyForHydration(
          waitForAccess,
          document.documentElement.getAttribute(SHELL_ACCESS_STATE_ATTRIBUTE),
        )) {
          accessObserver?.disconnect();
          hydrate();
        }
      });
      accessObserver.observe(document.documentElement, {
        attributeFilter: [SHELL_ACCESS_STATE_ATTRIBUTE],
        attributes: true,
      });
    }

    return () => {
      active = false;
      accessObserver?.disconnect();
      log.info("hydrator_stopped");
      unmountCmsModules();
    };
  }, [waitForAccess]);

  return null;
}
