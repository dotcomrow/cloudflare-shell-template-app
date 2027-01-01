import {
  buildCmsContentRouteCandidates,
  normalizeCmsContentRoutePattern,
  normalizeCmsContentSlug,
  resolveCmsContentCacheKey,
  resolveCmsLanguageFromAcceptLanguage,
} from "./directus/cache-key";
import { DEFAULT_COLLECTION, DEFAULT_RELEASE_CHANNEL } from "./directus/constants";
import { isMissingCmsCacheTable } from "./directus/cache-store";
import type { D1Database } from "./directus/types";

export type CachedPageBindings = {
  CACHE?: D1Database;
  DIRECTUS_CONTENT_COLLECTION?: string;
  DIRECTUS_CONTENT_APP_ID?: string;
  DIRECTUS_CONTENT_SITE_KEY?: string;
  DIRECTUS_CONTENT_RELEASE_CHANNEL?: string;
  DIRECTUS_CONTENT_SLUG?: string;
  DIRECTUS_CONTENT_USE_SLUG_FILTER?: string;
  DIRECTUS_CACHE_KEY?: string;
};

const PUBLIC_CACHE_METADATA_TIMEOUT_MS = 750;

async function readPublicCacheMetadata<T>(
  lookup: () => Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      lookup(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Public HTML cache metadata lookup timed out")),
          PUBLIC_CACHE_METADATA_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveCachedPageMetadata(
  pathname: string,
  acceptLanguage: string | null,
  env: CachedPageBindings,
  { allowRoutePattern = true, requireMatchingSlug = false, retryUnavailable = false }: {
    allowRoutePattern?: boolean;
    requireMatchingSlug?: boolean;
    retryUnavailable?: boolean;
  } = {},
): Promise<Record<string, unknown> | undefined> {
  const db = env.CACHE;
  if (!db) return undefined;

  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Slug normalization rejects malformed encodings.
  }
  const slug = normalizeCmsContentSlug(decoded) ?? normalizeCmsContentSlug(env.DIRECTUS_CONTENT_SLUG);
  if (!slug) return undefined;

  const collection = env.DIRECTUS_CONTENT_COLLECTION?.trim() ?? "";
  const channel = env.DIRECTUS_CONTENT_RELEASE_CHANNEL?.trim().toLowerCase();
  const useSlugFilter = !["0", "false", "no", "off"].includes(
    env.DIRECTUS_CONTENT_USE_SLUG_FILTER?.trim().toLowerCase() ?? "",
  );
  const candidates = allowRoutePattern ? buildCmsContentRouteCandidates(slug) : [slug];
  for (const candidate of candidates) {
    const cacheKey = resolveCmsContentCacheKey({
      collection: /^[A-Za-z_][A-Za-z0-9_]*$/.test(collection) ? collection : DEFAULT_COLLECTION,
      appId: env.DIRECTUS_CONTENT_APP_ID,
      siteKey: env.DIRECTUS_CONTENT_SITE_KEY,
      releaseChannel: channel === "prod" || channel === "preview" ? channel : DEFAULT_RELEASE_CHANNEL,
      languageCode: resolveCmsLanguageFromAcceptLanguage(acceptLanguage),
      slug: candidate,
      useSlugFilter,
    }, env.DIRECTUS_CACHE_KEY?.trim());

    // Select only the fields required to check whether this route is public.
    const lookup = () => db.prepare(`
      SELECT json_extract(payload, '$.slug') AS slug,
             json_extract(payload, '$.pageCacheEnabled') AS pageCacheEnabled,
             json_extract(payload, '$.pageCacheBrowserMaxAgeSeconds') AS pageCacheBrowserMaxAgeSeconds,
             json_extract(payload, '$.pageCacheCdnMaxAgeSeconds') AS pageCacheCdnMaxAgeSeconds,
             json_extract(payload, '$.pageCacheStaleWhileRevalidateSeconds') AS pageCacheStaleWhileRevalidateSeconds,
             json_extract(payload, '$.forceLoginForPageAccess') AS forceLoginForPageAccess,
             json_extract(payload, '$.requiredRoleForPageAccess') AS requiredRoleForPageAccess,
             json_extract(payload, '$.contentHash') AS contentHash
        FROM cms_cache WHERE cache_key = ?1 LIMIT 1
    `).bind(cacheKey).first<Record<string, unknown>>();
    let row: Record<string, unknown> | null;
    try {
      row = await (retryUnavailable ? readPublicCacheMetadata(lookup) : lookup());
    } catch (error) {
      if (!retryUnavailable || isMissingCmsCacheTable(error)) return undefined;
      try {
        row = await readPublicCacheMetadata(lookup);
      } catch {
        console.warn("Public HTML cache metadata unavailable after retry", { channel });
        return undefined;
      }
    }
    if (row && (!requireMatchingSlug || normalizeCmsContentRoutePattern(row.slug) === candidate)) return row;
  }
  return undefined;
}
