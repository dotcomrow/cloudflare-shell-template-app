"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { hasRequiredRole } from "@lib/auth/roles";
import { subscribeToAuthState } from "@lib/auth/runtime";
import type { McpTool } from "@lib/cms/public-mcp-tools";

type BrowserTool = Pick<McpTool, "name" | "title" | "description" | "inputSchema"> & {
  annotations?: { readOnlyHint?: boolean };
};

type ModelContext = {
  registerTool(tool: Omit<BrowserTool, "annotations"> & {
    annotations: { readOnlyHint: boolean; consequentialHint: boolean; untrustedContentHint: true };
    execute(input: Record<string, unknown>, options?: { signal?: AbortSignal }): Promise<unknown>;
  }, options: { signal: AbortSignal }): void | Promise<void>;
};

type CatalogResult = {
  tools?: BrowserTool[];
  structuredContent?: unknown;
  isError?: boolean;
};

async function requestToolCatalog(
  method: "tools/list" | "tools/call",
  params: Record<string, unknown>,
  signal: AbortSignal,
  signedIn: boolean,
): Promise<CatalogResult> {
  const headers = new Headers({
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "MCP-Protocol-Version": "2025-11-25",
  });
  if (signedIn) {
    const { platformGraphqlAccessToken } = await import("@lib/cms/modules/shell-runtime-v1");
    const token = await platformGraphqlAccessToken(signal);
    if (!token) throw new Error("Sign in to use this app's tools.");
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch("/api/browser-mcp", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal,
  });
  if (!response.ok) throw new Error("The app's tools are unavailable.");
  const payload = await response.json() as { result?: CatalogResult; error?: unknown };
  if (payload.error || !payload.result || payload.result.isError) {
    throw new Error("The tool could not complete its request.");
  }
  return payload.result;
}

export default function AppAgentTools({ publicPage, requiredRole }: {
  publicPage: boolean;
  requiredRole?: string;
}) {
  const pathname = usePathname();
  useEffect(() => {
    const context = (document as Document & { modelContext?: ModelContext }).modelContext;
    if (!context) return;

    let active: AbortController | undefined;
    let previousToken: string | undefined;
    const unsubscribe = subscribeToAuthState(state => {
      const role = requiredRole?.trim().toLowerCase() === "none" ? undefined : requiredRole;
      const hasPageAccess = state.isAuthenticated && hasRequiredRole(role, state.accessToken, state.idToken);
      const token = hasPageAccess ? state.accessToken : "";
      if (previousToken === token) return;
      previousToken = token;
      active?.abort();
      if (!token && !publicPage) return;

      const registration = new AbortController();
      active = registration;
      const signedIn = Boolean(token);
      const register = async () => {
        let result: CatalogResult;
        try {
          result = await requestToolCatalog("tools/list", {}, registration.signal, signedIn);
        } catch (error) {
          if (!signedIn || !publicPage || registration.signal.aborted) throw error;
          result = await requestToolCatalog("tools/list", {}, registration.signal, false);
        }

        for (const tool of result.tools ?? []) {
          if (registration.signal.aborted) break;
          const readOnly = tool.annotations?.readOnlyHint === true;
          const currentPage = tool.name === "read_public_page" && publicPage;
          try {
            await context.registerTool({
              name: tool.name,
              title: tool.title,
              description: currentPage
                ? `${tool.description} If no path is supplied, read the current page.` : tool.description,
              inputSchema: currentPage ? { ...tool.inputSchema, required: [] } : tool.inputSchema,
              annotations: { readOnlyHint: readOnly, consequentialHint: !readOnly, untrustedContentHint: true },
              async execute(input, options) {
                const signal = options?.signal
                  ? AbortSignal.any([registration.signal, options.signal]) : registration.signal;
                const args = currentPage && !Object.hasOwn(input, "path") ? { ...input, path: pathname } : input;
                const response = await requestToolCatalog("tools/call", { name: tool.name, arguments: args },
                  signal, signedIn && tool.name.startsWith("gravitee_"));
                return response.structuredContent;
              },
            }, { signal: registration.signal });
          } catch {
            // A browser can reject an individual definition without affecting other tools.
          }
        }
      };
      void register().catch(() => {
        // Agent discovery is optional and has no effect on page rendering.
      });
    });
    return () => {
      unsubscribe();
      active?.abort();
    };
  }, [pathname, publicPage, requiredRole]);

  return null;
}
