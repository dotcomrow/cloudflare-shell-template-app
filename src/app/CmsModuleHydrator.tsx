"use client";

import { useEffect } from "react";
import { ensureSuncoastAuth } from "@lib/auth/runtime";
import { hydrateCmsModules, unmountCmsModules } from "@lib/cms/modules/runtime";

export default function CmsModuleHydrator() {
  useEffect(() => {
    ensureSuncoastAuth();
    void hydrateCmsModules();
    return () => {
      unmountCmsModules();
    };
  }, []);

  return null;
}
