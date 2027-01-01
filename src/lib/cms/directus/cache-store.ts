import type { AppShellContent, CacheRow, D1Database } from "./types";

export const APP_SHELL_CACHE_PAYLOAD_VERSION = 11;
const PERSISTENT_CACHE_EXPIRES_AT_EPOCH = 253402300799; // 9999-12-31T23:59:59Z

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function ensureCacheTable(db: D1Database): Promise<void> {
  await db
    .prepare(`
      CREATE TABLE IF NOT EXISTS cms_cache (
        cache_key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        fetched_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )
    `)
    .run();
}

export function isMissingCmsCacheTable(error: unknown): boolean {
  const missingTable = /\bno such table:\s*(?:main\.)?cms_cache\b/i;
  return error instanceof Error && (
    missingTable.test(error.message) ||
    (error.cause instanceof Error && missingTable.test(error.cause.message))
  );
}

async function withCmsCacheTable<T>(db: D1Database, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isMissingCmsCacheTable(error)) throw error;
    // Initialize a newly provisioned database without sending DDL for every hit.
    await ensureCacheTable(db);
    return operation();
  }
}

export async function readCache(db: D1Database, cacheKey: string): Promise<CacheRow | null> {
  return withCmsCacheTable(db, () => db
    .prepare(`
      SELECT payload, fetched_at, expires_at
      FROM cms_cache
      WHERE cache_key = ?1
      LIMIT 1
    `)
    .bind(cacheKey)
    .first<CacheRow>());
}

export async function writeCache(
  db: D1Database,
  cacheKey: string,
  content: AppShellContent,
): Promise<{ fetchedAt: string; expiresAt: string }> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAtEpoch = PERSISTENT_CACHE_EXPIRES_AT_EPOCH;
  const payload = JSON.stringify({
    cachePayloadVersion: APP_SHELL_CACHE_PAYLOAD_VERSION,
    collection: content.collection,
    slug: content.slug,
    languageCode: content.languageCode,
    resolvedLanguageCode: content.resolvedLanguageCode,
    languageFallbackUsed: content.languageFallbackUsed,
    hero: content.hero,
    sections: content.sections,
    renderedHtml: content.renderedHtml,
    renderedCss: content.renderedCss,
    themeCssLight: content.themeCssLight,
    themeCssDark: content.themeCssDark,
    layoutTemplateKey: content.layoutTemplateKey,
    layoutChrome: content.layoutChrome,
    themePackageKey: content.themePackageKey,
    themeMode: content.themeMode,
    widgetDockEnabled: content.widgetDockEnabled,
    profilePreferencesEnabled: content.profilePreferencesEnabled,
    shellWidgetText: content.shellWidgetText,
    themeSwitcherPosition: content.themeSwitcherPosition,
    themeSwitcherDockDirection: content.themeSwitcherDockDirection,
    analyticsGoogleMeasurementId: content.analyticsGoogleMeasurementId,
    analyticsOpenObserveRumScriptUrl: content.analyticsOpenObserveRumScriptUrl,
    analyticsOpenObserveRumConfig: content.analyticsOpenObserveRumConfig,
    pageCacheEnabled: content.pageCacheEnabled,
    pageCacheBrowserMaxAgeSeconds: content.pageCacheBrowserMaxAgeSeconds,
    pageCacheCdnMaxAgeSeconds: content.pageCacheCdnMaxAgeSeconds,
    pageCacheStaleWhileRevalidateSeconds: content.pageCacheStaleWhileRevalidateSeconds,
    forceLoginForPageAccess: content.forceLoginForPageAccess,
    requiredRoleForPageAccess: content.requiredRoleForPageAccess,
    headTitle: content.headTitle,
    headDescription: content.headDescription,
    headThemeColor: content.headThemeColor,
    headManifestUrl: content.headManifestUrl,
    headManifestShortName: content.headManifestShortName,
    headManifestScreenshotWideUrl: content.headManifestScreenshotWideUrl,
    headManifestScreenshotNarrowUrl: content.headManifestScreenshotNarrowUrl,
    headSplashImageUrl: content.headSplashImageUrl,
    headIconUrl: content.headIconUrl,
    headAppleTouchIconUrl: content.headAppleTouchIconUrl,
    headShortcutIconUrl: content.headShortcutIconUrl,
    headIconSvgUrl: content.headIconSvgUrl,
    headIcon16Url: content.headIcon16Url,
    headIcon32Url: content.headIcon32Url,
    headIcon180Url: content.headIcon180Url,
    headIcon192Url: content.headIcon192Url,
    headIcon512Url: content.headIcon512Url,
    headMaskIconUrl: content.headMaskIconUrl,
    headMaskIconColor: content.headMaskIconColor,
    headCanonicalUrl: content.headCanonicalUrl,
    headRobots: content.headRobots,
    headGenerator: content.headGenerator,
    contentHash: content.contentHash,
    fetchedAt: content.fetchedAt,
  });

  await withCmsCacheTable(db, () => db
    .prepare(`
      INSERT INTO cms_cache (cache_key, payload, fetched_at, expires_at)
      VALUES (?1, ?2, ?3, ?4)
      ON CONFLICT(cache_key) DO UPDATE SET
        payload = excluded.payload,
        fetched_at = excluded.fetched_at,
        expires_at = excluded.expires_at
    `)
    .bind(cacheKey, payload, now, expiresAtEpoch)
    .run());

  return {
    fetchedAt: new Date(now * 1000).toISOString(),
    expiresAt: new Date(expiresAtEpoch * 1000).toISOString(),
  };
}

function extractAffectedRows(result: unknown): number | undefined {
  if (!isRecord(result)) {
    return undefined;
  }

  const meta = result.meta;
  if (!isRecord(meta)) {
    return undefined;
  }

  const changes = meta.changes;
  if (typeof changes !== "number" || !Number.isFinite(changes)) {
    return undefined;
  }

  return changes;
}

export async function purgeCacheTable(db: D1Database): Promise<number | undefined> {
  const result = await withCmsCacheTable(db, () => db.prepare("DELETE FROM cms_cache").run());
  return extractAffectedRows(result);
}

export async function purgeCacheEntry(
  db: D1Database,
  cacheKey: string,
): Promise<number | undefined> {
  const result = await withCmsCacheTable(db, () => db
    .prepare("DELETE FROM cms_cache WHERE cache_key = ?1")
    .bind(cacheKey)
    .run());
  return extractAffectedRows(result);
}

export async function purgeCacheEntriesByPrefix(
  db: D1Database,
  cacheKeyPrefix: string,
): Promise<number | undefined> {
  const result = await withCmsCacheTable(db, () => db
    .prepare("DELETE FROM cms_cache WHERE substr(cache_key, 1, length(?1)) = ?1")
    .bind(cacheKeyPrefix)
    .run());
  return extractAffectedRows(result);
}
