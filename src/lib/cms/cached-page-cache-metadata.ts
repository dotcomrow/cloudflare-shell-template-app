import {
  buildCmsContentRouteCandidates,
  normalizeCmsContentRoutePattern,
  normalizeCmsContentSlug,
  resolveCmsContentCacheKey,
  resolveCmsLanguageFromAcceptLanguage,
} from "./directus/cache-key";
import { DEFAULT_COLLECTION, DEFAULT_RELEASE_CHANNEL } from "./directus/constants";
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

export async function resolveCachedPageMetadata(
  pathname: string,
  acceptLanguage: string | null,
  env: CachedPageBindings,
  { allowRoutePattern = true, requireMatchingSlug = false }: {
    allowRoutePattern?: boolean;
    requireMatchingSlug?: boolean;
  } = {},
): Promise<Record<string, unknown> | undefined> {
  if (!env.CACHE) return undefined;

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

    try {
      // Select only routing and response policy fields, not the rendered page.
      const row = await env.CACHE.prepare(`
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
      if (row && (!requireMatchingSlug || normalizeCmsContentRoutePattern(row.slug) === candidate)) return row;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
