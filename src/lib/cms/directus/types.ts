export type GraphQLError = {
  message: string;
};

export type GraphQLPayload<TData> = {
  data?: TData;
  errors?: GraphQLError[];
};

export type TokenPayload = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
};

export type D1PreparedStatement = {
  bind: (...values: unknown[]) => D1PreparedStatement;
  first: <TRow = unknown>() => Promise<TRow | null>;
  run: () => Promise<unknown>;
};

export type D1Database = {
  exec: (query: string) => Promise<unknown>;
  prepare: (query: string) => D1PreparedStatement;
};

export type ServiceBindingFetcher = {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};

export type RequestAuthMode = "bearer" | "client-headers-only" | "none";

export type CacheRow = {
  payload: string;
  fetched_at: number;
  expires_at: number;
};

export type CmsQueryConfig = {
  collection: string;
  fields: string[];
  slug: string;
  languageCode: string;
  slugField: string;
  appId: string;
  siteKey: string;
  releaseChannel: "preview" | "prod";
  useSlugFilter: boolean;
};

export type AppShellContentOptions = {
  slug?: string;
  languageCode?: string;
};

export type CmsLayoutConfig = {
  collection: string;
  fields: string[];
  pageLayoutField: string;
  pageLayoutChromeField: string;
  templateKeyField: string;
  htmlField: string;
  cssField: string;
};

export type CmsThemeConfig = {
  collection: string;
  fields: string[];
  pageThemeField: string;
  pageThemeModeField: string;
  pageThemeSwitcherPositionField: string;
  pageThemeSwitcherDockDirectionField: string;
  pageWidgetDockEnabledField: string;
  themeKeyField: string;
  cssLightField: string;
  cssDarkField: string;
  cssField: string;
};

export type CmsAnalyticsConfig = {
  pageGaMeasurementIdField: string;
  pageOpenObserveRumScriptUrlField: string;
  pageOpenObserveRumConfigField: string;
};

export type CmsPageCacheConfig = {
  pageCacheEnabledField: string;
  pageCacheBrowserMaxAgeSecondsField: string;
  pageCacheCdnMaxAgeSecondsField: string;
  pageCacheStaleWhileRevalidateSecondsField: string;
};

export type CmsAccessConfig = {
  pageForceLoginForPageAccessField: string;
  pageRequiredRoleForPageAccessField: string;
};

export type CmsHeadConfig = {
  pageHeadTitleField: string;
  pageHeadDescriptionField: string;
  pageHeadThemeColorField: string;
  pageHeadManifestUrlField: string;
  pageHeadManifestShortNameField: string;
  pageHeadManifestScreenshotWideUrlField: string;
  pageHeadManifestScreenshotNarrowUrlField: string;
  pageHeadSplashImageUrlField: string;
  pageHeadIconUrlField: string;
  pageHeadAppleTouchIconUrlField: string;
  pageHeadShortcutIconUrlField: string;
  pageHeadIconSvgUrlField: string;
  pageHeadIcon16UrlField: string;
  pageHeadIcon32UrlField: string;
  pageHeadIcon180UrlField: string;
  pageHeadIcon192UrlField: string;
  pageHeadIcon512UrlField: string;
  pageHeadMaskIconUrlField: string;
  pageHeadMaskIconColorField: string;
  pageHeadCanonicalUrlField: string;
  pageHeadRobotsField: string;
  pageHeadGeneratorField: string;
};

export type CmsCacheConfig = {
  key: string;
  keyPrefix: string | null;
  allowRuntimeRefresh: boolean;
  seedOnMiss: boolean;
};

export type AppShellSection = {
  id?: string | number;
  title?: string;
  subtitle?: string;
  body?: string;
  cta_label?: string;
  cta_url?: string;
  updated_at?: string;
  slot?: string;
  module_key?: string;
  template_key?: string;
  rendered_html?: string;
  props_json?: Record<string, unknown> | string;
  [key: string]: unknown;
};

export type AppShellWidgetTextContent = {
  contentKey?: string;
  requestedLanguageCode: string;
  resolvedLanguageCode: string;
  languageFallbackUsed: boolean;
  sourceContentVersion?: number;
  contentJson: Record<string, unknown>;
};

export type AppShellContent = {
  collection: string;
  siteKey: string;
  slug: string;
  languageCode: string;
  resolvedLanguageCode?: string;
  languageFallbackUsed?: boolean;
  releaseChannel: "preview" | "prod";
  cachePayloadVersion?: number;
  hero: AppShellSection | null;
  sections: AppShellSection[];
  renderedHtml: string;
  renderedCss?: string;
  themeCssLight?: string;
  themeCssDark?: string;
  layoutTemplateKey?: string;
  layoutChrome?: "carded" | "bare";
  themePackageKey?: string;
  themeMode?: "auto" | "light" | "dark";
  widgetDockEnabled?: boolean;
  profilePreferencesEnabled?: boolean;
  shellWidgetText?: AppShellWidgetTextContent;
  themeSwitcherPosition?: "top-right" | "top-left" | "bottom-right" | "bottom-left";
  themeSwitcherDockDirection?: "vertical" | "horizontal";
  analyticsGoogleMeasurementId?: string;
  analyticsOpenObserveRumScriptUrl?: string;
  analyticsOpenObserveRumConfig?: Record<string, unknown>;
  pageCacheEnabled?: boolean;
  pageCacheBrowserMaxAgeSeconds?: number;
  pageCacheCdnMaxAgeSeconds?: number;
  pageCacheStaleWhileRevalidateSeconds?: number;
  forceLoginForPageAccess?: boolean;
  requiredRoleForPageAccess?: string;
  headTitle?: string;
  headDescription?: string;
  headThemeColor?: string;
  headManifestUrl?: string;
  headManifestShortName?: string;
  headManifestScreenshotWideUrl?: string;
  headManifestScreenshotNarrowUrl?: string;
  headSplashImageUrl?: string;
  headIconUrl?: string;
  headAppleTouchIconUrl?: string;
  headShortcutIconUrl?: string;
  headIconSvgUrl?: string;
  headIcon16Url?: string;
  headIcon32Url?: string;
  headIcon180Url?: string;
  headIcon192Url?: string;
  headIcon512Url?: string;
  headMaskIconUrl?: string;
  headMaskIconColor?: string;
  headCanonicalUrl?: string;
  headRobots?: string;
  headGenerator?: string;
  contentHash?: string;
  fetchedAt: string;
  error?: string;
  source: "cache" | "origin";
  cacheKey: string;
  cacheState: "hit-fresh" | "hit-stale" | "miss" | "origin";
  expiresAt?: string;
};

export type AppShellCacheVersion = {
  cacheKey: string;
  slug: string;
  languageCode: string;
  contentHash: string | null;
  fetchedAt?: string;
  cacheState: AppShellContent["cacheState"];
};

export type AppShellSitemapEntry = {
  slug: string;
  path: string;
  canonicalUrl?: string;
  lastModified?: string;
  title?: string;
  description?: string;
};

export type AppShellCacheRefreshResult = {
  ok: boolean;
  cacheKey: string;
  slug: string;
  languageCode: string;
  contentHash?: string;
  assetsDiscovered?: number;
  assetsPrewarmed?: number;
  assetsFailed?: number;
  fetchedAt: string;
  expiresAt?: string;
  purgedEntries?: number;
  mode: "refresh" | "purge-and-refresh";
  error?: string;
  source: "origin";
};

export type AppShellCachePurgeScope = "all" | "cache-key-prefix";

export type AppShellCachePurgeResult = {
  ok: boolean;
  cacheKey: string;
  slug: string;
  languageCode: string;
  fetchedAt: string;
  purgedEntries?: number;
  mode: "purge";
  error?: string;
  source: "cache";
};

export type AppShellCacheRefreshOptions = {
  purgeAll?: boolean;
  purgeBeforeRefresh?: AppShellCachePurgeScope | false;
  assetBaseUrl?: string;
  slug?: string;
  languageCode?: string;
};

export type AppShellCachePurgeOptions = {
  slug?: string;
  languageCode?: string;
  purgeScope?: AppShellCachePurgeScope;
};

export type PageBlockLink = {
  id: string;
  collection: string;
  item: string;
  sort: number;
  slot?: string;
  parent_block_id?: string;
};
