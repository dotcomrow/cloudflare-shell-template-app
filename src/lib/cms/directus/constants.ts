export const DEFAULT_COLLECTION = "cms_pages";
export const DEFAULT_FIELDS = [
  "id",
  "slug",
  "title",
  "status",
  "app_id",
  "site_key",
  "release_channel",
  "seo_title",
  "seo_description",
  "layout_template_key",
  "layout_chrome",
  "theme_package_key",
  "theme_mode",
  "widget_dock_enabled",
  "theme_switcher_position",
  "theme_switcher_dock_direction",
  "analytics_google_measurement_id",
  "analytics_openobserve_rum_script_url",
  "analytics_openobserve_rum_config",
  "page_cache_enabled",
  "page_cache_browser_max_age_seconds",
  "page_cache_cdn_max_age_seconds",
  "page_cache_stale_while_revalidate_seconds",
  "head_title",
  "head_description",
  "head_theme_color",
  "head_manifest_url",
  "head_manifest_short_name",
  "head_manifest_screenshot_wide_url",
  "head_manifest_screenshot_narrow_url",
  "head_splash_image_url",
  "head_icon_url",
  "head_apple_touch_icon_url",
  "head_icon_shortcut_url",
  "head_icon_svg_url",
  "head_icon_16_url",
  "head_icon_32_url",
  "head_icon_180_url",
  "head_icon_192_url",
  "head_icon_512_url",
  "head_icon_mask_url",
  "head_icon_mask_color",
  "head_canonical_url",
  "head_robots",
  "head_generator",
  "force_login_for_page_access",
  "required_role_for_page_access",
  "blocks",
];
export const DEFAULT_LAYOUT_COLLECTION = "cms_layout_templates";
export const DEFAULT_LAYOUT_FIELDS = ["id", "template_key", "status", "site_key", "html", "css"];
export const DEFAULT_PAGE_LAYOUT_FIELD = "layout_template_key";
export const DEFAULT_PAGE_LAYOUT_CHROME_FIELD = "layout_chrome";
export const DEFAULT_LAYOUT_TEMPLATE_KEY_FIELD = "template_key";
export const DEFAULT_LAYOUT_HTML_FIELD = "html";
export const DEFAULT_LAYOUT_CSS_FIELD = "css";
export const DEFAULT_THEME_COLLECTION = "cms_theme_packages";
export const DEFAULT_THEME_FIELDS = ["id", "theme_key", "status", "site_key", "css_light", "css_dark", "css"];
export const DEFAULT_PAGE_THEME_FIELD = "theme_package_key";
export const DEFAULT_PAGE_THEME_MODE_FIELD = "theme_mode";
export const DEFAULT_PAGE_THEME_SWITCHER_POSITION_FIELD = "theme_switcher_position";
export const DEFAULT_PAGE_THEME_SWITCHER_DOCK_DIRECTION_FIELD = "theme_switcher_dock_direction";
export const DEFAULT_PAGE_WIDGET_DOCK_ENABLED_FIELD = "widget_dock_enabled";
export const DEFAULT_PAGE_GA_MEASUREMENT_ID_FIELD = "analytics_google_measurement_id";
export const DEFAULT_PAGE_OPENOBSERVE_RUM_SCRIPT_URL_FIELD =
  "analytics_openobserve_rum_script_url";
export const DEFAULT_PAGE_OPENOBSERVE_RUM_CONFIG_FIELD = "analytics_openobserve_rum_config";
export const DEFAULT_PAGE_CACHE_ENABLED_FIELD = "page_cache_enabled";
export const DEFAULT_PAGE_CACHE_BROWSER_MAX_AGE_SECONDS_FIELD =
  "page_cache_browser_max_age_seconds";
export const DEFAULT_PAGE_CACHE_CDN_MAX_AGE_SECONDS_FIELD = "page_cache_cdn_max_age_seconds";
export const DEFAULT_PAGE_CACHE_STALE_WHILE_REVALIDATE_SECONDS_FIELD =
  "page_cache_stale_while_revalidate_seconds";
export const DEFAULT_PAGE_FORCE_LOGIN_FOR_PAGE_ACCESS_FIELD = "force_login_for_page_access";
export const DEFAULT_PAGE_REQUIRED_ROLE_FOR_PAGE_ACCESS_FIELD =
  "required_role_for_page_access";
export const DEFAULT_PAGE_HEAD_TITLE_FIELD = "head_title";
export const DEFAULT_PAGE_HEAD_DESCRIPTION_FIELD = "head_description";
export const DEFAULT_PAGE_HEAD_THEME_COLOR_FIELD = "head_theme_color";
export const DEFAULT_PAGE_HEAD_MANIFEST_URL_FIELD = "head_manifest_url";
export const DEFAULT_PAGE_HEAD_MANIFEST_SHORT_NAME_FIELD = "head_manifest_short_name";
export const DEFAULT_PAGE_HEAD_MANIFEST_SCREENSHOT_WIDE_URL_FIELD =
  "head_manifest_screenshot_wide_url";
export const DEFAULT_PAGE_HEAD_MANIFEST_SCREENSHOT_NARROW_URL_FIELD =
  "head_manifest_screenshot_narrow_url";
export const DEFAULT_PAGE_HEAD_SPLASH_IMAGE_URL_FIELD = "head_splash_image_url";
export const DEFAULT_PAGE_HEAD_ICON_URL_FIELD = "head_icon_url";
export const DEFAULT_PAGE_HEAD_APPLE_TOUCH_ICON_URL_FIELD = "head_apple_touch_icon_url";
export const DEFAULT_PAGE_HEAD_SHORTCUT_ICON_URL_FIELD = "head_icon_shortcut_url";
export const DEFAULT_PAGE_HEAD_ICON_SVG_URL_FIELD = "head_icon_svg_url";
export const DEFAULT_PAGE_HEAD_ICON_16_URL_FIELD = "head_icon_16_url";
export const DEFAULT_PAGE_HEAD_ICON_32_URL_FIELD = "head_icon_32_url";
export const DEFAULT_PAGE_HEAD_ICON_180_URL_FIELD = "head_icon_180_url";
export const DEFAULT_PAGE_HEAD_ICON_192_URL_FIELD = "head_icon_192_url";
export const DEFAULT_PAGE_HEAD_ICON_512_URL_FIELD = "head_icon_512_url";
export const DEFAULT_PAGE_HEAD_MASK_ICON_URL_FIELD = "head_icon_mask_url";
export const DEFAULT_PAGE_HEAD_MASK_ICON_COLOR_FIELD = "head_icon_mask_color";
export const DEFAULT_PAGE_HEAD_CANONICAL_URL_FIELD = "head_canonical_url";
export const DEFAULT_PAGE_HEAD_ROBOTS_FIELD = "head_robots";
export const DEFAULT_PAGE_HEAD_GENERATOR_FIELD = "head_generator";
export const DEFAULT_THEME_KEY_FIELD = "theme_key";
export const DEFAULT_THEME_CSS_LIGHT_FIELD = "css_light";
export const DEFAULT_THEME_CSS_DARK_FIELD = "css_dark";
export const DEFAULT_THEME_CSS_FIELD = "css";
export const DEFAULT_SLUG_FIELD = "slug";
export const DEFAULT_RELEASE_CHANNEL = "preview";
export const DEFAULT_CACHE_KEY_PREFIX = "app-shell";
export const DEFAULT_CACHE_SITE_SCOPE = "global";
export const DEFAULT_CACHE_APP_SCOPE = "app";
export const DEFAULT_CACHE_SLUG_SCOPE = "all";
export const DEFAULT_LANGUAGE_CODE = "en";
export const DEFAULT_CACHE_LANGUAGE_SCOPE = "en";
export const DEFAULT_ALLOW_RUNTIME_REFRESH = false;
export const DEFAULT_SEED_ON_MISS = true;
export const DEFAULT_DEBUG_LOGS = false;
export const DEFAULT_TOKEN_REQUEST_MAX_ATTEMPTS = 3;
export const DEFAULT_TOKEN_REQUEST_RETRY_BASE_MS = 250;
export const DEFAULT_TOKEN_REQUEST_TIMEOUT_MS = 6000;
export const DEFAULT_GRAPHQL_REQUEST_MAX_ATTEMPTS = 4;
export const DEFAULT_GRAPHQL_REQUEST_RETRY_BASE_MS = 350;
export const DEFAULT_ALLOW_CLIENT_HEADER_AUTH_FALLBACK = false;
export const DEFAULT_SERVICE_BINDING_ENDPOINT = "https://graphql.internal/graphql";
export const DEFAULT_LOCAL_FALLBACK_ENDPOINT = "http://localhost:8788/graphql";
export const PAGE_BLOCKS_COLLECTION = "cms_page_blocks";
export const RICH_TEXT_BLOCK_COLLECTION = "cms_block_rich_text";
export const HERO_BLOCK_COLLECTION = "cms_block_hero";
export const MODULE_BLOCK_COLLECTION = "cms_block_module";
export const TEMPLATE_REF_BLOCK_COLLECTION = "cms_block_template_ref";
export const CONTENT_REF_BLOCK_COLLECTION = "cms_block_content_ref";
export const CONTENT_ITEMS_COLLECTION = "cms_content_items";
export const CONTENT_TEMPLATES_COLLECTION = "cms_content_templates";
export const TEMPLATE_FUNCTIONS_COLLECTION = "cms_template_functions";
export const MODULES_COLLECTION = "cms_modules";

export const identifierPattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const templateSlotPattern = /\{\{\s*slot:([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}/g;
export const TOKEN_EXPIRY_SAFETY_SECONDS = 30;
export const RETRYABLE_TOKEN_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504, 522, 523, 524]);
export const RETRYABLE_GRAPHQL_STATUS_CODES = new Set([
  408,
  409,
  425,
  429,
  500,
  502,
  503,
  504,
  522,
  523,
  524,
]);
