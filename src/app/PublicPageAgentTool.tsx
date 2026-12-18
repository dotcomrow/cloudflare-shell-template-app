"use client";

import { useEffect } from "react";

type ModelContext = {
  registerTool(tool: {
    name: string;
    description: string;
    inputSchema: { type: "object"; properties: Record<string, never>; additionalProperties: false };
    annotations: { readOnlyHint: true; untrustedContentHint: true };
    execute(input: unknown, options?: { signal?: AbortSignal }): Promise<string>;
  }, options: { signal: AbortSignal }): void | Promise<void>;
};

export default function PublicPageAgentTool() {
  useEffect(() => {
    const context = (document as Document & { modelContext?: ModelContext }).modelContext;
    if (!context) return;
    const registration = new AbortController();
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    void Promise.resolve().then(() => context.registerTool({
      name: "read_public_page",
      description: "Read the published content of the current public page as Markdown.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute(_input, options) {
        const response = await fetch(url, {
          headers: { Accept: "text/markdown" },
          credentials: "omit",
          redirect: "error",
          signal: options?.signal ?? registration.signal,
        });
        if (!response.ok || !response.headers.get("content-type")?.startsWith("text/markdown")) {
          throw new Error("Public Markdown is unavailable for this page.");
        }
        return response.text();
      },
    }, { signal: registration.signal })).catch(() => {
      // Tool registration is optional and does not affect page rendering.
    });

    return () => registration.abort();
  }, []);

  return null;
}
