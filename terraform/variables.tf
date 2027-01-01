variable "org_name" {
  description = "Organization name"
  type        = string
  nullable    = false
}
variable "domain" {
  description = "domain in cloudflare"
  type        = string
  nullable    = false
}

variable "cloudflare_token" {
  description = "Cloudflare token"
  type        = string
  nullable    = false
  sensitive   = true
}

variable "cloudflare_account_id" {
  description = "Cloudflare account id"
  type        = string
  nullable    = false
}

variable "cloudflare_zone_id" {
  description = "cloudflare worker zone id"
  type        = string
  nullable    = false
}

variable "r2_access_key_id" {
  description = "Deprecated legacy Cloudflare R2 S3 API access key ID. Current Terraform-managed cache buckets use cloudflare_token and the Cloudflare R2 REST API instead."
  type        = string
  default     = ""
  nullable    = false
  sensitive   = true
}

variable "r2_secret_access_key" {
  description = "Deprecated legacy Cloudflare R2 S3 API secret access key. Current Terraform-managed cache buckets use cloudflare_token and the Cloudflare R2 REST API instead."
  type        = string
  default     = ""
  nullable    = false
  sensitive   = true
}

variable "project_name" {
  description = "project name"
  type        = string
  nullable    = false
}

variable "worker_service_name_production" {
  description = "Optional explicit production Worker service name for custom domain mapping. Defaults to <project_name>."
  type        = string
  default     = ""
  nullable    = false
}

variable "worker_service_name_preview" {
  description = "Optional explicit preview Worker service name. Defaults to <project_name>-preview."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_auth_app_slug_production" {
  description = "Optional auth-gateway app slug used by production browser login. Defaults to a slugified project_name."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition = trimspace(var.app_auth_app_slug_production) == "" || can(regex("^[a-z0-9][a-z0-9-]*$", trimspace(var.app_auth_app_slug_production)))
    error_message = "app_auth_app_slug_production must match ^[a-z0-9][a-z0-9-]*$ when set."
  }
}

variable "app_auth_app_slug_preview" {
  description = "Optional auth-gateway app slug used by preview browser login. Defaults to <slugified project_name>-preview."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition = trimspace(var.app_auth_app_slug_preview) == "" || can(regex("^[a-z0-9][a-z0-9-]*$", trimspace(var.app_auth_app_slug_preview)))
    error_message = "app_auth_app_slug_preview must match ^[a-z0-9][a-z0-9-]*$ when set."
  }
}

variable "app_auth_gateway_url" {
  description = "Auth-gateway base URL used by browser login. Leave empty to default by keycloak_realm (internal -> https://login-internal.suncoast.systems, external -> https://login.suncoast.systems)."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition = trimspace(var.app_auth_gateway_url) == "" || can(regex("^https://[^\\s]+$", trimspace(var.app_auth_gateway_url)))
    error_message = "app_auth_gateway_url must be a valid https URL."
  }
}

variable "app_graphql_ws_url" {
  description = "Optional direct graphql-transport-ws endpoint used only when app_graphql_ws_same_origin_proxy is false."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.app_graphql_ws_url) == "" || can(regex("^wss://[^\\s]+$", trimspace(var.app_graphql_ws_url)))
    error_message = "app_graphql_ws_url must be a valid wss URL."
  }
}

variable "app_graphql_ws_same_origin_proxy" {
  description = "Route the shared GraphQL WebSocket through this shell's same-origin /graphql proxy so HttpOnly browser-subscription ownership context can be attached server-side."
  type        = bool
  default     = true
  nullable    = false
}

variable "app_auth_gateway_admin_url" {
  description = "Auth-gateway admin API base URL used for app registration updates. Leave empty to default by keycloak_realm (internal -> https://login-internal.suncoast.systems, external -> https://login.suncoast.systems)."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.app_auth_gateway_admin_url) == "" || can(regex("^https://[^\\s]+$", trimspace(var.app_auth_gateway_admin_url)))
    error_message = "app_auth_gateway_admin_url must be a valid https URL."
  }
}

variable "app_auth_gateway_admin_token" {
  description = "Bearer token for authenticated auth-gateway admin API calls."
  type        = string
  default     = ""
  nullable    = false
  sensitive   = true

  validation {
    condition     = !var.manage_auth_gateway_app_registrations || trimspace(var.app_auth_gateway_admin_token) != ""
    error_message = "app_auth_gateway_admin_token must be set when manage_auth_gateway_app_registrations is true."
  }
}

variable "manage_auth_gateway_app_registrations" {
  description = "Set true to have Terraform update auth-gateway app registrations from the Terraform agent runtime."
  type        = bool
  default     = true
  nullable    = false
}

variable "app_auth_gateway_request_timeout_seconds" {
  description = "Timeout in seconds for auth-gateway app registration HTTP requests executed by the Terraform agent."
  type        = number
  default     = 30
  nullable    = false

  validation {
    condition     = var.app_auth_gateway_request_timeout_seconds >= 5 && var.app_auth_gateway_request_timeout_seconds <= 120
    error_message = "app_auth_gateway_request_timeout_seconds must be between 5 and 120."
  }
}

variable "app_auth_base_url_production" {
  description = "Optional explicit production app base URL for auth-gateway registration. Defaults to https://<project_name>.<domain>."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.app_auth_base_url_production) == "" || can(regex("^https://[^\\s]+$", trimspace(var.app_auth_base_url_production)))
    error_message = "app_auth_base_url_production must be a valid https URL when set."
  }
}

variable "app_auth_base_url_preview" {
  description = "Optional explicit preview app base URL for auth-gateway registration. Defaults to https://<project_name>-preview.<domain>."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.app_auth_base_url_preview) == "" || can(regex("^https://[^\\s]+$", trimspace(var.app_auth_base_url_preview)))
    error_message = "app_auth_base_url_preview must be a valid https URL when set."
  }
}

variable "deployment_environment" {
  description = "Target environment for this workspace run: production or preview."
  type        = string
  default     = "production"
  nullable    = false

  validation {
    condition     = contains(["production", "preview"], lower(trimspace(var.deployment_environment)))
    error_message = "deployment_environment must be one of: production, preview."
  }
}

variable "graphql_service_name_production" {
  description = "GraphQL proxy Worker service name bound to GRAPHQL in production."
  type        = string
  default     = "cf-suncoast-graphql-proxy-prod"
  nullable    = false
}

variable "graphql_service_name_preview" {
  description = "GraphQL proxy Worker service name bound to GRAPHQL in preview."
  type        = string
  default     = "cf-suncoast-graphql-proxy-dev"
  nullable    = false
}

variable "ssr_functions_service_name_production" {
  description = "Shared SSR function runtime Worker service name used by production shells."
  type        = string
  default     = "suncoast-ssr-functions"
  nullable    = false
}

variable "ssr_functions_service_name_preview" {
  description = "Shared SSR function runtime Worker service name used by preview shells."
  type        = string
  default     = "suncoast-ssr-functions-preview"
  nullable    = false
}

variable "cms_template_function_runtime_timeout_ms" {
  description = "Maximum time allowed for one shared SSR runtime invocation."
  type        = number
  default     = 7000
  nullable    = false

  validation {
    condition     = var.cms_template_function_runtime_timeout_ms >= 100 && var.cms_template_function_runtime_timeout_ms <= 30000
    error_message = "cms_template_function_runtime_timeout_ms must be between 100 and 30000."
  }
}

variable "cms_template_function_runtime_max_response_bytes" {
  description = "Maximum JSON response size accepted from the shared SSR runtime."
  type        = number
  default     = 1048576
  nullable    = false

  validation {
    condition     = var.cms_template_function_runtime_max_response_bytes >= 1024 && var.cms_template_function_runtime_max_response_bytes <= 10485760
    error_message = "cms_template_function_runtime_max_response_bytes must be between 1024 and 10485760."
  }
}

variable "worker_compatibility_date" {
  description = "Cloudflare Workers compatibility date for app deployments."
  type        = string
  default     = "2026-02-17"
  nullable    = false
}

variable "worker_compatibility_flags" {
  description = "Cloudflare Workers compatibility flags for app deployments."
  type        = list(string)
  default     = ["nodejs_compat", "fetch_redirect_error"]
  nullable    = false
}

variable "platform_notification_organization_id" {
  description = "Optional platform organization id stamped onto browser notification subscriptions registered by this app deployment."
  type        = string
  default     = ""
  nullable    = false
}

variable "platform_notification_app_id" {
  description = "Optional platform app id stamped onto browser notification subscriptions registered by this app deployment."
  type        = string
  default     = ""
  nullable    = false
}

variable "cms_template_function_worker_loader_binding" {
  description = "Cloudflare Dynamic Worker Loader binding name used by the shell for approved JavaScript CMS template functions."
  type        = string
  default     = "TEMPLATE_FUNCTION_LOADER"
  nullable    = false

  validation {
    condition     = can(regex("^[A-Za-z_][A-Za-z0-9_]*$", var.cms_template_function_worker_loader_binding))
    error_message = "cms_template_function_worker_loader_binding must be a valid JavaScript binding identifier."
  }
}

variable "cms_template_function_execution_timeout_ms" {
  description = "Maximum time the shell waits for one CMS JavaScript template function execution."
  type        = number
  default     = 1000
  nullable    = false

  validation {
    condition     = var.cms_template_function_execution_timeout_ms >= 50 && var.cms_template_function_execution_timeout_ms <= 10000
    error_message = "cms_template_function_execution_timeout_ms must be between 50 and 10000."
  }
}

variable "cms_template_function_local_eval_enabled" {
  description = "Enable direct local eval/new Function fallback for CMS JavaScript template functions when no Dynamic Worker Loader binding exists. Keep false for Cloudflare deployments."
  type        = bool
  default     = false
  nullable    = false
}

variable "worker_production_hostname" {
  description = "Optional explicit production custom domain hostname. Defaults to <project_name>.<domain>."
  type        = string
  default     = ""
  nullable    = false
}

variable "worker_preview_hostname" {
  description = "Optional explicit preview custom domain hostname. Defaults to <project_name>-preview.<domain>."
  type        = string
  default     = ""
  nullable    = false
}

variable "manage_worker_domains" {
  description = "Set true to let Terraform manage cloudflare_workers_custom_domain resources."
  type        = bool
  default     = true
  nullable    = false
}

variable "manage_worker_routes" {
  description = "Set true to let Terraform manage cloudflare_workers_route resources."
  type        = bool
  default     = true
  nullable    = false
}

variable "worker_production_route_pattern" {
  description = "Optional explicit production route pattern. Defaults to <worker_production_hostname>/* (or <project_name>.<domain>/* when hostname is empty)."
  type        = string
  default     = ""
  nullable    = false
}

variable "worker_preview_route_pattern" {
  description = "Optional explicit preview route pattern. Defaults to <worker_preview_hostname>/* (or <project_name>-preview.<domain>/* when hostname is empty)."
  type        = string
  default     = ""
  nullable    = false
}

variable "enable_workers_dev_subdomain" {
  description = "Set true to publish this Worker service on workers.dev."
  type        = bool
  default     = true
  nullable    = false
}

variable "enable_workers_dev_previews" {
  description = "Set true to enable version previews on workers.dev."
  type        = bool
  default     = true
  nullable    = false
}

variable "enable_worker_observability" {
  description = "Set true to keep Cloudflare Worker Observability enabled. Requires trace propagation feature enabled on the Cloudflare account."
  type        = bool
  default     = false
  nullable    = false
}

variable "worker_observability_head_sampling_rate" {
  description = "Top-level Worker observability head sampling rate (0.0-1.0)."
  type        = number
  default     = 1
  nullable    = false

  validation {
    condition     = var.worker_observability_head_sampling_rate >= 0 && var.worker_observability_head_sampling_rate <= 1
    error_message = "worker_observability_head_sampling_rate must be between 0 and 1."
  }
}

variable "enable_worker_observability_logs" {
  description = "Set true to enable Worker observability logs. Requires trace propagation feature enabled on the Cloudflare account."
  type        = bool
  default     = false
  nullable    = false
}

variable "worker_observability_logs_head_sampling_rate" {
  description = "Worker observability logs head sampling rate (0.0-1.0)."
  type        = number
  default     = 1
  nullable    = false

  validation {
    condition     = var.worker_observability_logs_head_sampling_rate >= 0 && var.worker_observability_logs_head_sampling_rate <= 1
    error_message = "worker_observability_logs_head_sampling_rate must be between 0 and 1."
  }
}

variable "enable_worker_observability_invocation_logs" {
  description = "Set true to keep Worker invocation logs enabled in Observability. Requires trace propagation feature enabled on the Cloudflare account."
  type        = bool
  default     = false
  nullable    = false
}

variable "manage_d1_resources" {
  description = "Set true for the workspace that owns D1 databases; false to look up existing databases by name."
  type        = bool
  default     = true
  nullable    = false
}

variable "worker_domain_environment_production" {
  description = "Legacy production route pattern fallback when worker_production_route_pattern is empty."
  type        = string
  default     = ""
  nullable    = false
}

variable "worker_domain_environment_preview" {
  description = "Legacy preview route pattern fallback when worker_preview_route_pattern is empty."
  type        = string
  default     = ""
  nullable    = false
}

variable "directus_client_id" {
  description = "Client id used by the GraphQL service to access Directus content. Used only when directus_client_lookup_from_vault=false."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.directus_client_id) != "" || var.directus_client_lookup_from_vault
    error_message = "directus_client_id must be set when directus_client_lookup_from_vault=false."
  }
}

variable "directus_client_secret" {
  description = "Client secret used by the GraphQL service to access Directus content. Used only when directus_client_lookup_from_vault=false."
  type        = string
  default     = ""
  nullable    = false
  sensitive   = true

  validation {
    condition     = trimspace(var.directus_client_secret) != "" || var.directus_client_lookup_from_vault
    error_message = "directus_client_secret must be set when directus_client_lookup_from_vault=false."
  }
}

variable "directus_client_lookup_from_vault" {
  description = "When true and directus_client_id/directus_client_secret are empty, resolve them from Vault KVv2."
  type        = bool
  default     = true
  nullable    = false
}

variable "directus_client_id_vault_mount" {
  description = "Vault KVv2 mount for Directus client id lookup."
  type        = string
  default     = "secret"
  nullable    = false
}

variable "directus_client_id_vault_name_template" {
  description = "Vault KVv2 secret name template for Directus client id lookup. Supports token {site_key}."
  type        = string
  default     = "keycloak-client-id-cms-site-{site_key}"
  nullable    = false
}

variable "directus_client_id_vault_field" {
  description = "Vault KVv2 field containing the Directus client id."
  type        = string
  default     = "value"
  nullable    = false
}

variable "directus_client_secret_vault_mount" {
  description = "Vault KVv2 mount for Directus client secret lookup."
  type        = string
  default     = "secret"
  nullable    = false
}

variable "directus_client_secret_vault_name_template" {
  description = "Vault KVv2 secret name template for Directus client secret lookup. Supports token {site_key}."
  type        = string
  default     = "keycloak-client-secret-cms-site-{site_key}"
  nullable    = false
}

variable "directus_client_secret_vault_field" {
  description = "Vault KVv2 field containing the Directus client secret."
  type        = string
  default     = "value"
  nullable    = false
}

variable "directus_graphql_endpoint" {
  description = "Directus GraphQL endpoint used by this app for cache refresh and origin pulls"
  type        = string
  nullable    = false
}

variable "directus_media_proxy_endpoint" {
  description = "Base URL used by the shell Worker to fetch Directus media through the GraphQL proxy Worker service."
  type        = string
  default     = "https://graphql.internal"
  nullable    = false
}

variable "directus_media_fetch_image_action" {
  description = "Hasura mutation field name (or comma-separated candidate names) used by /assets route to fetch media through the image action service. Leave blank to use auto-discovery/fallbacks."
  type        = string
  default     = ""
  nullable    = false
}

variable "directus_media_fetch_timeout_seconds" {
  description = "Timeout (seconds) passed to the media fetch action."
  type        = string
  default     = "20"
  nullable    = false
}

variable "directus_media_fetch_max_bytes" {
  description = "Maximum media bytes fetched per action request."
  type        = string
  default     = "52428800"
  nullable    = false
}

variable "directus_media_proxy_asset_path_prefix" {
  description = "Path prefix on the GraphQL proxy Worker used for Directus asset passthrough."
  type        = string
  default     = "/directus/assets"
  nullable    = false

  validation {
    condition     = startswith(var.directus_media_proxy_asset_path_prefix, "/")
    error_message = "directus_media_proxy_asset_path_prefix must start with '/'."
  }
}

variable "directus_media_cache_control" {
  description = "Cache-Control value applied when serving Directus media from the shell R2 cache."
  type        = string
  default     = "public, max-age=31536000, immutable"
  nullable    = false
}

variable "directus_auth_token_url" {
  description = "OAuth token endpoint used to exchange DIRECTUS_CLIENT_ID/SECRET for bearer tokens. Leave empty to use the managed Keycloak auth hostname + path."
  type        = string
  default     = ""
  nullable    = false
}

variable "keycloak_realm" {
  description = "Canonical Keycloak realm used by this deployment. Must be one of: internal, external."
  type        = string
  nullable    = false

  validation {
    condition     = contains(["internal", "external"], lower(trimspace(var.keycloak_realm)))
    error_message = "keycloak_realm must be one of: internal, external."
  }
}

variable "keycloak_auth_token_path" {
  description = "Optional override path appended to the managed Keycloak auth hostname when directus_auth_token_url is empty. Defaults to /realms/<keycloak_realm>/protocol/openid-connect/token."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.keycloak_auth_token_path) == "" || startswith(trimspace(var.keycloak_auth_token_path), "/")
    error_message = "keycloak_auth_token_path must start with '/' when provided."
  }
}

variable "keycloak_auth_jwks_path" {
  description = "Optional override path appended to the managed Keycloak auth hostname when cache_refresh_auth_jwks_url is empty and token URL derivation is unavailable. Defaults to /realms/<keycloak_realm>/protocol/openid-connect/certs."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.keycloak_auth_jwks_path) == "" || startswith(trimspace(var.keycloak_auth_jwks_path), "/")
    error_message = "keycloak_auth_jwks_path must start with '/' when provided."
  }
}

variable "manage_keycloak_auth_dns_record" {
  description = "Whether Terraform should manage the proxied DNS record used by DIRECTUS_AUTH_TOKEN_URL through Cloudflare Tunnel."
  type        = bool
  default     = false
  nullable    = false
}

variable "manage_keycloak_tunnel_config" {
  description = "Whether Terraform should manage ingress rules on the existing Keycloak Cloudflare Tunnel."
  type        = bool
  default     = false
  nullable    = false

  validation {
    condition     = !var.manage_keycloak_tunnel_config || var.manage_keycloak_auth_dns_record
    error_message = "manage_keycloak_auth_dns_record must be true when manage_keycloak_tunnel_config is true."
  }
}

variable "keycloak_tunnel_shared_owner_environment" {
  description = "Deployment environment that owns shared Keycloak auth DNS+tunnel resources (preview or production)."
  type        = string
  default     = "preview"
  nullable    = false

  validation {
    condition     = contains(["production", "preview"], lower(trimspace(var.keycloak_tunnel_shared_owner_environment)))
    error_message = "keycloak_tunnel_shared_owner_environment must be one of: production, preview."
  }
}

variable "keycloak_auth_dns_name" {
  description = "Relative DNS name for the Keycloak auth host in this zone."
  type        = string
  default     = "auth"
  nullable    = false

  validation {
    condition     = length(trimspace(var.keycloak_auth_dns_name)) > 0
    error_message = "keycloak_auth_dns_name must not be empty."
  }
}

variable "keycloak_tunnel_id" {
  description = "Cloudflare Tunnel UUID for Keycloak auth routing."
  type        = string
  default     = "47483fc8-1120-436a-a4d2-4ad1280f0e8c"
  nullable    = false

  validation {
    condition = (
      !var.manage_keycloak_auth_dns_record ||
      can(regex("^[0-9a-fA-F-]{36}$", trimspace(var.keycloak_tunnel_id)))
    )
    error_message = "keycloak_tunnel_id must be a valid UUID when manage_keycloak_auth_dns_record is true."
  }
}

variable "keycloak_tunnel_service" {
  description = "Origin service URL used by the Keycloak tunnel ingress rule (example: http://keycloak.keycloak.svc.cluster.local:8080)."
  type        = string
  default     = "http://keycloak.keycloak.svc.cluster.local:8080"
  nullable    = false

  validation {
    condition = (
      !var.manage_keycloak_tunnel_config ||
      can(regex("^https?://", trimspace(var.keycloak_tunnel_service)))
    )
    error_message = "keycloak_tunnel_service must start with http:// or https:// when manage_keycloak_tunnel_config is true."
  }
}

variable "directus_auth_scope" {
  description = "Optional OAuth scope sent during Directus token exchange."
  type        = string
  default     = ""
  nullable    = false
}

variable "directus_auth_audience" {
  description = "Optional OAuth audience sent during Directus token exchange. Used when cache_refresh_auth_audience_lookup_from_vault=false."
  type        = string
  default     = ""
  nullable    = false
}

variable "directus_token_request_max_attempts" {
  description = "Maximum attempts when exchanging DIRECTUS client credentials for a bearer token."
  type        = number
  default     = 2
  nullable    = false

  validation {
    condition     = var.directus_token_request_max_attempts >= 1 && var.directus_token_request_max_attempts <= 5
    error_message = "directus_token_request_max_attempts must be between 1 and 5."
  }
}

variable "directus_token_request_retry_base_ms" {
  description = "Base backoff (ms) between DIRECTUS token exchange retries."
  type        = number
  default     = 250
  nullable    = false

  validation {
    condition     = var.directus_token_request_retry_base_ms >= 50 && var.directus_token_request_retry_base_ms <= 10000
    error_message = "directus_token_request_retry_base_ms must be between 50 and 10000."
  }
}

variable "directus_token_request_timeout_ms" {
  description = "Timeout (ms) per DIRECTUS token exchange HTTP request."
  type        = number
  default     = 6000
  nullable    = false

  validation {
    condition     = var.directus_token_request_timeout_ms >= 500 && var.directus_token_request_timeout_ms <= 60000
    error_message = "directus_token_request_timeout_ms must be between 500 and 60000."
  }
}

variable "directus_allow_client_header_auth_fallback" {
  description = "Set false to fail fast when bearer token fetch fails."
  type        = string
  default     = "false"
  nullable    = false
}

variable "directus_content_collection" {
  description = "Directus collection name rendered in the app shell"
  type        = string
  default     = "cms_pages"
  nullable    = false
}

variable "directus_content_fields" {
  description = "Comma-separated Directus collection fields to request through GraphQL"
  type        = string
  default     = "id,slug,title,status,app_id,site_key,release_channel,seo_title,seo_description,layout_template_key,layout_chrome,theme_package_key,theme_mode,widget_dock_enabled,theme_switcher_position,theme_switcher_dock_direction,analytics_google_measurement_id,analytics_openobserve_rum_script_url,analytics_openobserve_rum_config,page_cache_enabled,page_cache_browser_max_age_seconds,page_cache_cdn_max_age_seconds,page_cache_stale_while_revalidate_seconds,head_title,head_description,head_theme_color,head_manifest_url,head_manifest_short_name,head_manifest_screenshot_wide_url,head_manifest_screenshot_narrow_url,head_splash_image_url,head_icon_url,head_apple_touch_icon_url,head_icon_shortcut_url,head_icon_svg_url,head_icon_16_url,head_icon_32_url,head_icon_180_url,head_icon_192_url,head_icon_512_url,head_icon_mask_url,head_icon_mask_color,head_canonical_url,head_robots,head_generator,force_login_for_page_access,required_role_for_page_access,blocks"
  nullable    = false
}

variable "directus_layout_collection" {
  description = "Directus layout template collection used to render page HTML."
  type        = string
  default     = "cms_layout_templates"
  nullable    = false
}

variable "directus_layout_fields" {
  description = "Comma-separated layout template fields requested through GraphQL."
  type        = string
  default     = "id,template_key,status,site_key,html,css"
  nullable    = false
}

variable "directus_page_layout_field" {
  description = "Field on the page collection that references the layout template key."
  type        = string
  default     = "layout_template_key"
  nullable    = false
}

variable "directus_layout_template_key_field" {
  description = "Field on the layout collection that stores the template key."
  type        = string
  default     = "template_key"
  nullable    = false
}

variable "directus_layout_html_field" {
  description = "Field on the layout collection that stores layout HTML."
  type        = string
  default     = "html"
  nullable    = false
}

variable "directus_layout_css_field" {
  description = "Field on the layout collection that stores layout CSS."
  type        = string
  default     = "css"
  nullable    = false
}

variable "directus_theme_collection" {
  description = "Directus theme package collection used to render per-page CSS."
  type        = string
  default     = "cms_theme_packages"
  nullable    = false
}

variable "directus_theme_fields" {
  description = "Comma-separated theme package fields requested through GraphQL."
  type        = string
  default     = "id,theme_key,status,site_key,css_light,css_dark,css"
  nullable    = false
}

variable "directus_page_theme_field" {
  description = "Field on the page collection that references the theme package key."
  type        = string
  default     = "theme_package_key"
  nullable    = false
}

variable "directus_page_theme_mode_field" {
  description = "Field on the page collection that selects theme variant mode (auto/light/dark)."
  type        = string
  default     = "theme_mode"
  nullable    = false
}

variable "directus_page_theme_switcher_position_field" {
  description = "Field on the page collection that controls theme selector anchor position (top-right/top-left/bottom-right/bottom-left)."
  type        = string
  default     = "theme_switcher_position"
  nullable    = false
}

variable "directus_page_theme_switcher_dock_direction_field" {
  description = "Field on the page collection that controls floating widget dock direction (vertical/horizontal)."
  type        = string
  default     = "theme_switcher_dock_direction"
  nullable    = false
}

variable "directus_page_ga_measurement_id_field" {
  description = "Field on the page collection that stores the Google Analytics 4 measurement id."
  type        = string
  default     = "analytics_google_measurement_id"
  nullable    = false
}

variable "directus_page_openobserve_rum_script_url_field" {
  description = "Field on the page collection that stores the OpenObserve RUM browser script URL."
  type        = string
  default     = "analytics_openobserve_rum_script_url"
  nullable    = false
}

variable "directus_page_openobserve_rum_config_field" {
  description = "Field on the page collection that stores OpenObserve RUM init JSON configuration."
  type        = string
  default     = "analytics_openobserve_rum_config"
  nullable    = false
}

variable "directus_theme_key_field" {
  description = "Field on the theme collection that stores the theme key."
  type        = string
  default     = "theme_key"
  nullable    = false
}

variable "directus_theme_css_light_field" {
  description = "Field on the theme collection that stores light-mode CSS."
  type        = string
  default     = "css_light"
  nullable    = false
}

variable "directus_theme_css_dark_field" {
  description = "Field on the theme collection that stores dark-mode CSS."
  type        = string
  default     = "css_dark"
  nullable    = false
}

variable "directus_theme_css_field" {
  description = "Field on the theme collection that stores theme CSS."
  type        = string
  default     = "css"
  nullable    = false
}

variable "directus_content_slug" {
  description = "Slug value used to filter the Directus app shell collection"
  type        = string
  default     = "home"
  nullable    = false
}

variable "directus_content_slug_field" {
  description = "Slug field name used for filtering Directus content"
  type        = string
  default     = "slug"
  nullable    = false
}

variable "directus_content_site_key" {
  description = "Directus site boundary used to filter content (site_key = value), normally internal or external. Defaults to keycloak_realm for backwards compatibility."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = trimspace(var.directus_content_site_key) == "" || can(regex("^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$", trimspace(var.directus_content_site_key)))
    error_message = "directus_content_site_key must start with a letter or number and contain only letters, numbers, hyphens, or underscores."
  }
}

variable "directus_content_app_id" {
  description = "Logical cms_apps UUID used to filter Directus pages (app_id = value). Required for app-scoped page delivery."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$", trimspace(var.directus_content_app_id)))
    error_message = "directus_content_app_id must be a valid UUID."
  }
}

variable "directus_content_use_slug_filter" {
  description = "Set to false to disable slug filtering and return collection rows directly"
  type        = string
  default     = "true"
  nullable    = false
}

variable "directus_cache_key" {
  description = "Optional explicit key used for the Directus app-shell cache row. Supports tokens: {collection}, {app_id}, {app}, {site_key}, {site}, {release_channel}, {channel}, {slug}, {language}, {language_code}, {locale}, {scope}."
  type        = string
  default     = ""
  nullable    = false
}

variable "directus_cache_ttl_seconds" {
  description = "Deprecated compatibility setting. App-shell content cache rows are treated as persistent by user traffic and replaced by /api/cache/refresh after CMS edits."
  type        = string
  default     = "315360000"
  nullable    = false
}

variable "directus_cache_allow_runtime_refresh" {
  description = "Break-glass setting. Set true only when user requests may fetch Directus origin directly on cache recovery paths."
  type        = string
  default     = "false"
  nullable    = false
}

variable "directus_cache_seed_on_miss" {
  description = "When true, an empty or invalid D1 cache can self-seed from origin on the first user request after deploy."
  type        = string
  default     = "true"
  nullable    = false
}

variable "directus_cache_refresh_mode_default" {
  description = "Default mode for /api/cache/refresh when no mode is supplied: refresh, purge, or purge-and-refresh."
  type        = string
  default     = "purge-and-refresh"
  nullable    = false

  validation {
    condition = contains(
      ["refresh", "purge", "purge-and-refresh"],
      lower(trimspace(var.directus_cache_refresh_mode_default)),
    )
    error_message = "directus_cache_refresh_mode_default must be one of: refresh, purge, purge-and-refresh."
  }
}

variable "cache_refresh_max_attempts" {
  description = "Maximum attempts the /api/cache/refresh endpoint will make when origin refresh fails with transient errors."
  type        = number
  default     = 6
  nullable    = false

  validation {
    condition     = var.cache_refresh_max_attempts >= 1 && var.cache_refresh_max_attempts <= 20
    error_message = "cache_refresh_max_attempts must be between 1 and 20."
  }
}

variable "cache_refresh_retry_base_ms" {
  description = "Base backoff (ms) between /api/cache/refresh retry attempts."
  type        = number
  default     = 750
  nullable    = false

  validation {
    condition     = var.cache_refresh_retry_base_ms >= 50 && var.cache_refresh_retry_base_ms <= 10000
    error_message = "cache_refresh_retry_base_ms must be between 50 and 10000."
  }
}

variable "app_monitoring_script_src" {
  description = "Optional monitoring script URL injected into the page layout."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_monitoring_script_inline" {
  description = "Optional inline monitoring JavaScript injected into the page layout."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_google_ads_client_id" {
  description = "Optional Google Ads client id (for adsbygoogle script injection)."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_log_client_server_enabled" {
  description = "Set true to send client logs from browser logger to APP_LOG_CLIENT_SERVER_ENDPOINT."
  type        = bool
  default     = true
  nullable    = false
}

variable "app_log_client_server_min_level" {
  description = "Minimum client log level sent to /api/log/events via browser logger transport."
  type        = string
  default     = "warn"
  nullable    = false

  validation {
    condition     = contains(["debug", "info", "warn", "error"], var.app_log_client_server_min_level)
    error_message = "app_log_client_server_min_level must be one of debug, info, warn, error."
  }
}

variable "app_log_client_server_endpoint" {
  description = "Client logger server endpoint. Keep this as a same-origin path for /api/log/events."
  type        = string
  default     = "/api/log/events"
  nullable    = false
}

variable "app_log_client_server_sample_rate" {
  description = "Sampling rate (0..1) for client logger server transport."
  type        = number
  default     = 1
  nullable    = false

  validation {
    condition     = var.app_log_client_server_sample_rate >= 0 && var.app_log_client_server_sample_rate <= 1
    error_message = "app_log_client_server_sample_rate must be between 0 and 1."
  }
}

variable "app_log_client_server_batch_size" {
  description = "Client log batch size when sending to APP_LOG_CLIENT_SERVER_ENDPOINT."
  type        = number
  default     = 20
  nullable    = false

  validation {
    condition     = var.app_log_client_server_batch_size >= 1 && var.app_log_client_server_batch_size <= 100
    error_message = "app_log_client_server_batch_size must be between 1 and 100."
  }
}

variable "app_log_client_server_flush_ms" {
  description = "Client log flush interval in ms for APP_LOG_CLIENT_SERVER_ENDPOINT batching."
  type        = number
  default     = 1500
  nullable    = false

  validation {
    condition     = var.app_log_client_server_flush_ms >= 200 && var.app_log_client_server_flush_ms <= 60000
    error_message = "app_log_client_server_flush_ms must be between 200 and 60000."
  }
}

variable "app_log_client_server_max_queue" {
  description = "Max client-side queue depth for logs awaiting upload to APP_LOG_CLIENT_SERVER_ENDPOINT."
  type        = number
  default     = 200
  nullable    = false

  validation {
    condition     = var.app_log_client_server_max_queue >= 20 && var.app_log_client_server_max_queue <= 2000
    error_message = "app_log_client_server_max_queue must be between 20 and 2000."
  }
}

variable "app_log_ingest_max_request_bytes" {
  description = "Max request body size accepted by the shell client-log ingestion endpoint."
  type        = number
  default     = 1048576
  nullable    = false

  validation {
    condition     = var.app_log_ingest_max_request_bytes >= 1024 && var.app_log_ingest_max_request_bytes <= 1048576
    error_message = "app_log_ingest_max_request_bytes must be between 1024 and 1048576."
  }
}

variable "app_log_ingest_max_events" {
  description = "Max event count accepted by the shell client-log ingestion endpoint."
  type        = number
  default     = 120
  nullable    = false

  validation {
    condition     = var.app_log_ingest_max_events >= 1 && var.app_log_ingest_max_events <= 500
    error_message = "app_log_ingest_max_events must be between 1 and 500."
  }
}

variable "app_log_openobserve_proxy_url" {
  description = "Required OpenObserve proxy base URL used by server-side telemetry forwarding."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_log_openobserve_proxy_hmac_secret" {
  description = "Shared HMAC secret used by the shell Worker to sign requests for OpenObserve proxy validation."
  type        = string
  default     = ""
  nullable    = false
  sensitive   = true
}

variable "app_log_openobserve_rum_endpoint" {
  description = "Same-origin endpoint inside this app where browser telemetry is posted."
  type        = string
  default     = "/api/log/events/v1/rum"
  nullable    = false

  validation {
    condition     = can(regex("^/", trimspace(var.app_log_openobserve_rum_endpoint)))
    error_message = "app_log_openobserve_rum_endpoint must be a same-origin path beginning with /."
  }
}

variable "app_log_openobserve_logs_endpoint" {
  description = "Same-origin endpoint inside this app where browser logs SDK telemetry is posted."
  type        = string
  default     = "/api/log/events/v1/logs"
  nullable    = false

  validation {
    condition     = can(regex("^/", trimspace(var.app_log_openobserve_logs_endpoint)))
    error_message = "app_log_openobserve_logs_endpoint must be a same-origin path beginning with /."
  }
}

variable "app_log_openobserve_rum_script_url" {
  description = "Browser URL for the hosted OpenObserve RUM bundle. Use a same-origin path when the workflow vendors the SDK assets."
  type        = string
  default     = "/openobserve/openobserve-rum.js"
  nullable    = false

  validation {
    condition = (
      trimspace(var.app_log_openobserve_rum_script_url) == "" ||
      can(regex("^(https?://|/[^/])", trimspace(var.app_log_openobserve_rum_script_url)))
    )
    error_message = "app_log_openobserve_rum_script_url must be empty, an http(s) URL, or a same-origin path beginning with /."
  }
}

variable "app_log_openobserve_global_enabled" {
  description = "When true, deployment-wide OpenObserve env defaults enable RUM on pages that do not have CMS OpenObserve fields set."
  type        = bool
  default     = false
  nullable    = false
}

variable "app_log_openobserve_max_request_bytes" {
  description = "Max raw OpenObserve browser SDK upload size accepted by the shell proxy endpoint. Replay and profiling uploads are multipart and can be larger than JSON RUM events."
  type        = number
  default     = 4194304
  nullable    = false

  validation {
    condition     = var.app_log_openobserve_max_request_bytes >= 1024 && var.app_log_openobserve_max_request_bytes <= 8388608
    error_message = "app_log_openobserve_max_request_bytes must be between 1024 and 8388608."
  }
}

variable "app_log_openobserve_proxy_rum_path" {
  description = "Path on APP_LOG_OPENOBSERVE_PROXY_URL that receives RUM payloads."
  type        = string
  default     = "/api/default/rum/_json"
  nullable    = false

  validation {
    condition     = can(regex("^/", trimspace(var.app_log_openobserve_proxy_rum_path)))
    error_message = "app_log_openobserve_proxy_rum_path must begin with /."
  }
}

variable "app_log_openobserve_client_token" {
  description = "OpenObserve browser RUM client token injected into init config."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_log_openobserve_application_id" {
  description = "OpenObserve RUM application identifier; if unset, deployment uses project_name."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_log_openobserve_site" {
  description = "Unauthenticated OpenObserve browser SDK intake/proxy host. Do not use the shell/page host or the authenticated Teleport GUI host."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_log_openobserve_site_allowlist" {
  description = "Comma-separated hostnames or suffixes accepted from browser SDK o2site fallback when app_log_openobserve_site is unset."
  type        = string
  default     = ".suncoast.systems"
  nullable    = false
}

variable "app_log_openobserve_service" {
  description = "OpenObserve service tag used by browser RUM and logs; if unset, deployment uses project_name."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_log_openobserve_env" {
  description = "OpenObserve environment tag used by browser RUM and logs; if unset, deployment uses deployment_environment."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_log_openobserve_version" {
  description = "OpenObserve version tag used by browser RUM and logs; if unset, deployment uses app_build_version."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_log_openobserve_organization_identifier" {
  description = "OpenObserve organization identifier used in browser SDK intake paths."
  type        = string
  default     = "default"
  nullable    = false
}

variable "app_log_openobserve_api_version" {
  description = "OpenObserve browser SDK intake API version."
  type        = string
  default     = "v1"
  nullable    = false
}

variable "app_log_openobserve_insecure_http" {
  description = "Set true only for local non-TLS OpenObserve browser SDK intake."
  type        = bool
  default     = false
  nullable    = false
}

variable "app_log_openobserve_proxy_log_path" {
  description = "Path on APP_LOG_OPENOBSERVE_PROXY_URL that receives shell log payloads."
  type        = string
  default     = "/api/default/logs/_json"
  nullable    = false

  validation {
    condition     = can(regex("^/", trimspace(var.app_log_openobserve_proxy_log_path)))
    error_message = "app_log_openobserve_proxy_log_path must begin with /."
  }
}

variable "app_log_openobserve_browser_rum_version" {
  description = "OpenObserve browser SDK package version used to vendor the RUM and Logs browser bundles."
  type        = string
  default     = "0.4.1"
  nullable    = false
}

variable "app_log_openobserve_npm_sdk_enabled" {
  description = "Set true only when using bundled npm OpenObserve SDK initialization instead of the hosted browser scripts."
  type        = bool
  default     = false
  nullable    = false
}

variable "app_html_cache_control" {
  description = "Browser Cache-Control value applied to anonymous HTML/document responses. Private responses always use no-store."
  type        = string
  default     = "public, max-age=0, must-revalidate"
  nullable    = false
}

variable "app_html_cdn_cache_control" {
  description = "Shared CDN cache policy applied to anonymous HTML/document responses. Private responses always use no-store."
  type        = string
  default     = "public, max-age=60, stale-while-revalidate=604800, stale-if-error=604800"
  nullable    = false
}

variable "app_public_html_edge_cache_preview_hostname" {
  description = "Exact preview hostname that opts an external app into public HTML caching on its configured preview and production hosts. An empty value disables it."
  type        = string
  default     = "www-preview.suncoast.systems"
  nullable    = false
}

variable "app_public_html_edge_min_stale_while_revalidate_seconds" {
  description = "Minimum background revalidation window for eligible public HTML with stale-while-revalidate enabled. Zero preserves the CMS window."
  type        = number
  default     = 604800
  nullable    = false

  validation {
    condition = (
      var.app_public_html_edge_min_stale_while_revalidate_seconds >= 0 &&
      var.app_public_html_edge_min_stale_while_revalidate_seconds <= 604800 &&
      floor(var.app_public_html_edge_min_stale_while_revalidate_seconds) == var.app_public_html_edge_min_stale_while_revalidate_seconds
    )
    error_message = "The public HTML background revalidation window must be a whole number from 0 to 604800 seconds."
  }
}

variable "app_static_cache_control" {
  description = "Optional Cache-Control value applied to static assets."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_service_worker_cache_control" {
  description = "Optional Cache-Control value applied to generated service worker assets."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_content_version_check_enabled" {
  description = "Enable browser-side content hash checks against /api/cache/version."
  type        = string
  default     = "true"
  nullable    = false
}

variable "app_content_version_endpoint" {
  description = "Endpoint used by the browser to read the latest content hash."
  type        = string
  default     = "/api/cache/version"
  nullable    = false
}

variable "app_content_version_query_param" {
  description = "Query parameter used when reloading to a newer content hash."
  type        = string
  default     = "cmsv"
  nullable    = false
}

variable "app_build_version" {
  description = "Build version label shown in the shell profile metadata."
  type        = string
  default     = "dev"
  nullable    = false
}

variable "app_build_commit" {
  description = "Build commit hash shown in the shell profile metadata."
  type        = string
  default     = ""
  nullable    = false
}

variable "app_build_timestamp" {
  description = "Build timestamp (UTC ISO8601) shown in the shell profile metadata."
  type        = string
  default     = ""
  nullable    = false
}

variable "cache_refresh_auth_jwks_url" {
  description = "JWKS URL used to verify bearer tokens for /api/cache/refresh. Leave empty to derive from DIRECTUS_AUTH_TOKEN_URL (same host/path family)."
  type        = string
  default     = ""
  nullable    = false
}

variable "cache_refresh_auth_issuer" {
  description = "Optional override for expected issuer claim for /api/cache/refresh bearer tokens. Defaults to https://<keycloak_auth_hostname>/realms/<keycloak_realm>."
  type        = string
  default     = ""
  nullable    = false
}

variable "cache_refresh_auth_audience" {
  description = "Comma-separated accepted audience values for /api/cache/refresh bearer tokens. Used when cache_refresh_auth_audience_lookup_from_vault=false."
  type        = string
  default     = ""
  nullable    = false
}

variable "cache_refresh_auth_audience_lookup_from_vault" {
  description = "When true and cache_refresh_auth_audience is empty, read the audience from Vault KVv2."
  type        = bool
  default     = true
  nullable    = false
}

variable "vault_addr" {
  description = "Vault address used for audience lookup (e.g. https://vault.example.com)."
  type        = string
  default     = ""
  nullable    = false
}

variable "vault_token" {
  description = "Vault token used for audience lookup."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "vault_namespace" {
  description = "Optional Vault namespace used for audience lookup."
  type        = string
  default     = ""
  nullable    = false
}

variable "cache_refresh_auth_audience_vault_mount" {
  description = "Vault KVv2 mount for audience lookup."
  type        = string
  default     = "secret"
  nullable    = false
}

variable "cache_refresh_auth_audience_vault_name" {
  description = "Vault KVv2 secret name for audience lookup (path after mount)."
  type        = string
  default     = "keycloak-client-id-graphql-api"
  nullable    = false
}

variable "cache_refresh_auth_audience_vault_field" {
  description = "Vault KVv2 field name that contains the audience value."
  type        = string
  default     = "value"
  nullable    = false
}

variable "cache_refresh_auth_allowed_clients" {
  description = "Optional override for comma-separated allowed OAuth client IDs for /api/cache/refresh bearer tokens (matches azp/client_id). Defaults to cms-site-<keycloak_realm>."
  type        = string
  default     = ""
  nullable    = false
}

variable "cache_refresh_auth_jwks_timeout_ms" {
  description = "Timeout in milliseconds for JWKS fetches during /api/cache/refresh auth verification."
  type        = number
  default     = 12000
  nullable    = false

  validation {
    condition     = var.cache_refresh_auth_jwks_timeout_ms >= 1000 && var.cache_refresh_auth_jwks_timeout_ms <= 60000
    error_message = "cache_refresh_auth_jwks_timeout_ms must be between 1000 and 60000."
  }
}

variable "cache_refresh_auth_jwks_fetch_max_attempts" {
  description = "Maximum attempts per JWKS URL fetch during /api/cache/refresh auth verification."
  type        = number
  default     = 3
  nullable    = false

  validation {
    condition     = var.cache_refresh_auth_jwks_fetch_max_attempts >= 1 && var.cache_refresh_auth_jwks_fetch_max_attempts <= 10
    error_message = "cache_refresh_auth_jwks_fetch_max_attempts must be between 1 and 10."
  }
}

variable "cache_refresh_auth_jwks_fetch_retry_base_ms" {
  description = "Base backoff (ms) between JWKS fetch retries for /api/cache/refresh auth verification."
  type        = number
  default     = 400
  nullable    = false

  validation {
    condition     = var.cache_refresh_auth_jwks_fetch_retry_base_ms >= 50 && var.cache_refresh_auth_jwks_fetch_retry_base_ms <= 10000
    error_message = "cache_refresh_auth_jwks_fetch_retry_base_ms must be between 50 and 10000."
  }
}

variable "cache_refresh_auth_jwks_stale_max_age_ms" {
  description = "Maximum age (ms) for stale JWKS cache fallback when remote JWKS fetches fail."
  type        = number
  default     = 86400000
  nullable    = false

  validation {
    condition     = var.cache_refresh_auth_jwks_stale_max_age_ms >= 60000 && var.cache_refresh_auth_jwks_stale_max_age_ms <= 604800000
    error_message = "cache_refresh_auth_jwks_stale_max_age_ms must be between 60000 and 604800000."
  }
}

variable "d1_dev_cache_name" {
  description = "Optional override for preview D1 CACHE database name. Defaults to <project_name>-dev-cache."
  type        = string
  default     = ""
  nullable    = false
}

variable "d1_prod_cache_name" {
  description = "Optional override for production D1 CACHE database name. Defaults to <project_name>-prod-cache."
  type        = string
  default     = ""
  nullable    = false
}

variable "d1_dev_read_replication_mode" {
  description = "Preview D1 read replication mode."
  type        = string
  default     = "disabled"
  nullable    = false

  validation {
    condition     = contains(["auto", "disabled"], var.d1_dev_read_replication_mode)
    error_message = "d1_dev_read_replication_mode must be one of: auto, disabled."
  }
}

variable "d1_prod_read_replication_mode" {
  description = "Production D1 read replication mode."
  type        = string
  default     = "disabled"
  nullable    = false

  validation {
    condition     = contains(["auto", "disabled"], var.d1_prod_read_replication_mode)
    error_message = "d1_prod_read_replication_mode must be one of: auto, disabled."
  }
}

variable "manage_r2_resources" {
  description = "Set true for the workspace that owns R2 media cache buckets; false to bind to pre-existing bucket names."
  type        = bool
  default     = true
  nullable    = false
}

variable "r2_dev_media_cache_name" {
  description = "Optional override for preview R2 MEDIA bucket name. Defaults to <project_name>-dev-media-cache."
  type        = string
  default     = ""
  nullable    = false
}

variable "r2_prod_media_cache_name" {
  description = "Optional override for production R2 MEDIA bucket name. Defaults to <project_name>-prod-media-cache."
  type        = string
  default     = ""
  nullable    = false
}
