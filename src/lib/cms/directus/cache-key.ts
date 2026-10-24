import {
  DEFAULT_CACHE_KEY_PREFIX,
  DEFAULT_CACHE_LANGUAGE_SCOPE,
  DEFAULT_CACHE_APP_SCOPE,
  DEFAULT_CACHE_SITE_SCOPE,
  DEFAULT_CACHE_SLUG_SCOPE,
  DEFAULT_COLLECTION,
  DEFAULT_LANGUAGE_CODE,
  DEFAULT_RELEASE_CHANNEL,
} from "./constants";

export type CmsContentCacheKeyScope = {
  collection?: string;
  appId?: string;
  siteKey?: string;
  releaseChannel?: string;
  languageCode?: string;
  slug?: string;
  useSlugFilter?: boolean;
};

function sanitizeCacheKeySegment(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return fallback;
  }

  const sanitized = normalized
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");

  return sanitized.length > 0 ? sanitized : fallback;
}

function normalizeDefaultLanguageAlias(value: string): string {
  const normalized = value.trim().replace(/_/g, "-");
  const defaultLanguage = DEFAULT_LANGUAGE_CODE.toLowerCase();
  const lower = normalized.toLowerCase();

  if (lower === defaultLanguage || lower.startsWith(`${defaultLanguage}-`)) {
    return DEFAULT_LANGUAGE_CODE;
  }

  return normalized;
}

export function normalizeCmsContentSlug(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value
    .trim()
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .toLowerCase();
  if (!normalized) {
    return undefined;
  }
  if (normalized === "undefined" || normalized === "null") {
    return undefined;
  }

  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) {
    return undefined;
  }

  const valid = segments.every((segment) => /^[a-z0-9][a-z0-9._-]{0,127}$/.test(segment));
  return valid ? segments.join("/") : undefined;
}

export function normalizeCmsContentRoutePattern(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().replace(/^\/+/, "").replace(/\/+$/, "").toLowerCase();
  if (!normalized || normalized === "undefined" || normalized === "null") {
    return undefined;
  }
  const segments = normalized.split("/").filter(Boolean);
  const valid = segments.length > 0 && segments.every((segment) =>
    /^[a-z0-9][a-z0-9._-]{0,127}$/.test(segment)
    || /^:[a-z_][a-z0-9_]{0,63}$/.test(segment));
  return valid ? segments.join("/") : undefined;
}

export function matchCmsContentRoutePattern(
  pattern: string,
  slug: string,
): Record<string, string> | undefined {
  const normalizedPattern = normalizeCmsContentRoutePattern(pattern);
  const normalizedSlug = normalizeCmsContentSlug(slug);
  if (!normalizedPattern || !normalizedSlug) {
    return undefined;
  }
  const patternSegments = normalizedPattern.split("/");
  const slugSegments = normalizedSlug.split("/");
  if (patternSegments.length !== slugSegments.length) {
    return undefined;
  }
  const params: Record<string, string> = {};
  for (let index = 0; index < patternSegments.length; index += 1) {
    const patternSegment = patternSegments[index];
    const slugSegment = slugSegments[index];
    if (patternSegment.startsWith(":")) {
      params[patternSegment.slice(1)] = slugSegment;
    } else if (patternSegment !== slugSegment) {
      return undefined;
    }
  }
  return params;
}

export function buildCmsContentRouteCandidates(slug: string): string[] {
  const normalized = normalizeCmsContentSlug(slug);
  if (!normalized) {
    return [];
  }
  const segments = normalized.split("/");
  if (segments.length < 2) {
    return [normalized];
  }
  return [normalized, [...segments.slice(0, -1), ":slug"].join("/")];
}

export function normalizeCmsLanguageCode(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_LANGUAGE_CODE;
  }

  const candidate = value.trim().replace(/_/g, "-");
  if (!candidate || candidate === "*") {
    return DEFAULT_LANGUAGE_CODE;
  }

  if (!/^[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8}){0,8}$/.test(candidate)) {
    return DEFAULT_LANGUAGE_CODE;
  }

  try {
    const canonical = Intl.getCanonicalLocales(candidate)[0];
    return normalizeDefaultLanguageAlias(canonical || DEFAULT_LANGUAGE_CODE);
  } catch {
    return normalizeDefaultLanguageAlias(candidate.toLowerCase());
  }
}

export function resolveCmsLanguageFromAcceptLanguage(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return DEFAULT_LANGUAGE_CODE;
  }

  const candidates = value
    .split(",")
    .map((entry, index) => {
      const [rawTag, ...params] = entry.trim().split(";");
      const qParam = params.find((param) => param.trim().toLowerCase().startsWith("q="));
      const q = qParam ? Number.parseFloat(qParam.split("=")[1] ?? "") : 1;
      return {
        tag: rawTag.trim(),
        q: Number.isFinite(q) ? q : 0,
        index,
      };
    })
    .filter((entry) => entry.tag && entry.tag !== "*" && entry.q > 0)
    .sort((a, b) => (b.q === a.q ? a.index - b.index : b.q - a.q));

  for (const candidate of candidates) {
    const normalized = normalizeCmsLanguageCode(candidate.tag);
    if (normalized !== DEFAULT_LANGUAGE_CODE || /^en(?:-|$)/i.test(candidate.tag)) {
      return normalized;
    }
  }

  return DEFAULT_LANGUAGE_CODE;
}

export function resolveCmsContentCacheKey(
  scope: CmsContentCacheKeyScope,
  explicitKey = "",
): string {
  const collectionScope = sanitizeCacheKeySegment(scope.collection, DEFAULT_COLLECTION);
  const appScope = sanitizeCacheKeySegment(scope.appId, DEFAULT_CACHE_APP_SCOPE);
  const siteScope = sanitizeCacheKeySegment(scope.siteKey, DEFAULT_CACHE_SITE_SCOPE);
  const releaseChannelScope = sanitizeCacheKeySegment(
    scope.releaseChannel,
    DEFAULT_RELEASE_CHANNEL,
  );
  const languageScope = sanitizeCacheKeySegment(
    scope.languageCode,
    DEFAULT_CACHE_LANGUAGE_SCOPE,
  );
  const slugScope =
    scope.useSlugFilter === false
      ? DEFAULT_CACHE_SLUG_SCOPE
      : sanitizeCacheKeySegment(scope.slug, DEFAULT_CACHE_SLUG_SCOPE);

  if (!explicitKey) {
    return `${DEFAULT_CACHE_KEY_PREFIX}:${collectionScope}:${appScope}:${siteScope}:${releaseChannelScope}:${slugScope}:${languageScope}`;
  }

  const renderedExplicitKey = explicitKey
    .replaceAll("{collection}", collectionScope)
    .replaceAll("{language}", languageScope)
    .replaceAll("{language_code}", languageScope)
    .replaceAll("{locale}", languageScope)
    .replaceAll("{app_id}", appScope)
    .replaceAll("{app}", appScope)
    .replaceAll("{site_key}", siteScope)
    .replaceAll("{site}", siteScope)
    .replaceAll("{release_channel}", releaseChannelScope)
    .replaceAll("{channel}", releaseChannelScope)
    .replaceAll("{slug}", slugScope)
    .replaceAll("{scope}", `${appScope}:${siteScope}:${releaseChannelScope}:${slugScope}:${languageScope}`);
  const appScopedKey = /\{(?:app_id|app|scope)\}/.test(explicitKey)
    ? renderedExplicitKey
    : `${renderedExplicitKey}:${appScope}`;
  return /\{(?:language|language_code|locale|scope)\}/.test(explicitKey)
    ? appScopedKey
    : `${appScopedKey}:${languageScope}`;
}

export function resolveCmsContentCacheKeyPrefix(
  scope: CmsContentCacheKeyScope,
  explicitKey = "",
): string | null {
  if (explicitKey) {
    return null;
  }

  const collectionScope = sanitizeCacheKeySegment(scope.collection, DEFAULT_COLLECTION);
  const appScope = sanitizeCacheKeySegment(scope.appId, DEFAULT_CACHE_APP_SCOPE);
  const siteScope = sanitizeCacheKeySegment(scope.siteKey, DEFAULT_CACHE_SITE_SCOPE);
  const releaseChannelScope = sanitizeCacheKeySegment(
    scope.releaseChannel,
    DEFAULT_RELEASE_CHANNEL,
  );
  const slugScope =
    scope.useSlugFilter === false
      ? DEFAULT_CACHE_SLUG_SCOPE
      : sanitizeCacheKeySegment(scope.slug, DEFAULT_CACHE_SLUG_SCOPE);

  return `${DEFAULT_CACHE_KEY_PREFIX}:${collectionScope}:${appScope}:${siteScope}:${releaseChannelScope}:${slugScope}:`;
}
