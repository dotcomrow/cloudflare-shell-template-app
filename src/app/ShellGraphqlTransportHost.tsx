"use client";

import { useEffect } from "react";
import { installShellGraphqlTransportHost } from "@lib/cms/modules/shell-runtime-v1";

export default function ShellGraphqlTransportHost() {
  useEffect(() => {
    const root = document.getElementById("cms-root");
    const controller = new AbortController();

    installShellGraphqlTransportHost({
      signal: controller.signal,
      environment: {
        cacheKey: root?.dataset.cacheKey ?? "",
        contentHash: root?.dataset.contentHash ?? "",
        source: root?.dataset.source ?? "",
        graphql: {
          httpUrl: root?.dataset.graphqlHttpUrl ?? "",
          wsUrl: root?.dataset.graphqlWsUrl ?? "",
        },
      },
    });

    return () => controller.abort();
  }, []);

  return null;
}
