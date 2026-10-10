import {
  fetchAppShellCacheVersion,
  normalizeCmsContentRoutePattern,
} from "./directus";
import { buildCmsContentRouteCandidates } from "./directus/cache-key";
import type { AppShellCacheVersion } from "./directus/types";

type CacheVersionFetcher = (options: {
  slug?: string;
  languageCode?: string;
}) => Promise<AppShellCacheVersion>;

export async function fetchAppShellRouteCacheVersion(
  slug: string | undefined,
  languageCode: string,
  fetchVersion: CacheVersionFetcher = fetchAppShellCacheVersion,
): Promise<AppShellCacheVersion> {
  if (!slug) {
    return fetchVersion({ languageCode });
  }
  const normalizedPattern = normalizeCmsContentRoutePattern(slug);
  const candidates = slug.includes(":")
    ? (normalizedPattern ? [normalizedPattern] : [])
    : buildCmsContentRouteCandidates(slug);
  let exact: AppShellCacheVersion | undefined;
  for (const candidate of candidates) {
    const version = await fetchVersion({ slug: candidate, languageCode });
    if (candidate === slug) {
      exact = version;
    }
    if (version.contentHash) {
      return version;
    }
  }
  return exact ?? fetchVersion({ slug, languageCode });
}
