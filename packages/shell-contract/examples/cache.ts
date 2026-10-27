import type { JsonObject, ShellRuntimeV1 } from "@dotcomrow/shell-contract";

type CatalogSummary = JsonObject & {
  id: string;
  title: string;
  revision: string;
};

/** Cache public, non-sensitive content under the module's shell-owned scope. */
export async function cacheCatalogSummary(runtime: ShellRuntimeV1, summary: CatalogSummary) {
  return runtime.services.cache.put("catalog", summary.id, summary, {
    classification: "public",
    strategy: "stale-while-revalidate",
    maxAgeSeconds: 300,
    staleWhileRevalidateSeconds: 3600,
    maxEntries: 100,
    tags: ["catalog", `catalog:${summary.id}`],
    varyBy: ["app", "site", "channel", "locale"],
  });
}

/** Cache user-owned data. The host adds tenant and subject scope and purges it on identity changes. */
export async function cachePrivatePreferences(runtime: ShellRuntimeV1, preferences: JsonObject) {
  return runtime.services.cache.put("preferences", "current", preferences, {
    classification: "private",
    strategy: "cache-first",
    maxAgeSeconds: 86400,
    maxEntries: 1,
    tags: ["preferences"],
    varyBy: ["app", "site", "channel", "locale", "tenant", "user"],
    purgeOnSignOut: true,
  });
}

/** Invalidate every cached catalog record without knowing the host's physical cache keys. */
export async function invalidateCatalog(runtime: ShellRuntimeV1) {
  return runtime.services.cache.invalidate("catalog", { tags: ["catalog"] });
}
