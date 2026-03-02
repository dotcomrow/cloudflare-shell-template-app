"use client";

import { useEffect } from "react";
import { hydrateCmsModules, unmountCmsModules } from "@lib/cms/modules/runtime";

export default function CmsModuleHydrator() {
  useEffect(() => {
    void hydrateCmsModules();
    return () => {
      unmountCmsModules();
    };
  }, []);

  return null;
}
