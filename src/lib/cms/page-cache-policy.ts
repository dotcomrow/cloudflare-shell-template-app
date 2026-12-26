export const DEFAULT_BROWSER_PAGE_CACHE_CONTROL = "public, max-age=0, must-revalidate";
export const DEFAULT_CDN_PAGE_CACHE_CONTROL =
  "public, s-maxage=60, stale-while-revalidate=604800, stale-if-error=604800";

export type PageCacheHeaders = {
  browserCacheControl: string;
  cdnCacheControl: string;
};

function asOptionalString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  const normalized = asOptionalString(value)?.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized ?? "")) return true;
  if (["0", "false", "no", "off"].includes(normalized ?? "")) return false;
  return false;
}

export function cachedPageRequiresPrivateResponse(payload: Record<string, unknown>): boolean {
  return normalizeBoolean(payload.forceLoginForPageAccess);
}

function normalizeDurationSeconds(value: unknown, fallback: number, maxSeconds: number): number {
  const rawValue = typeof value === "number"
    ? value
    : Number.parseInt(asOptionalString(value) ?? "", 10);
  if (!Number.isFinite(rawValue)) return fallback;
  return Math.min(maxSeconds, Math.max(0, Math.floor(rawValue)));
}

function buildCdnCacheControl(maxAgeSeconds: number, staleWhileRevalidateSeconds: number): string {
  if (maxAgeSeconds <= 0) return DEFAULT_BROWSER_PAGE_CACHE_CONTROL;
  const directives = ["public", `s-maxage=${maxAgeSeconds}`];
  if (staleWhileRevalidateSeconds > 0) {
    directives.push(`stale-while-revalidate=${staleWhileRevalidateSeconds}`);
    directives.push(`stale-if-error=${staleWhileRevalidateSeconds}`);
  }
  return directives.join(", ");
}

export function resolveCachedPageCacheHeaders(
  payload: Record<string, unknown>,
): PageCacheHeaders | undefined {
  if (cachedPageRequiresPrivateResponse(payload)) return undefined;
  if (!normalizeBoolean(payload.pageCacheEnabled)) return undefined;

  const browserMaxAgeSeconds = normalizeDurationSeconds(
    payload.pageCacheBrowserMaxAgeSeconds,
    0,
    86400,
  );
  const cdnMaxAgeSeconds = normalizeDurationSeconds(
    payload.pageCacheCdnMaxAgeSeconds,
    60,
    604800,
  );
  const staleWhileRevalidateSeconds = normalizeDurationSeconds(
    payload.pageCacheStaleWhileRevalidateSeconds,
    604800,
    604800,
  );
  return {
    browserCacheControl: browserMaxAgeSeconds > 0
      ? `public, max-age=${browserMaxAgeSeconds}`
      : DEFAULT_BROWSER_PAGE_CACHE_CONTROL,
    cdnCacheControl: buildCdnCacheControl(cdnMaxAgeSeconds, staleWhileRevalidateSeconds),
  };
}
