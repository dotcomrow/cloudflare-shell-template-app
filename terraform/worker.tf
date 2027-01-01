locals {
  worker_build_dir                        = "${path.module}/.open-next"
  worker_entry_file                       = "${local.worker_build_dir}/worker.js"
  worker_assets_dir                       = "${local.worker_build_dir}/assets"
  flutter_web_enabled                     = fileexists("${local.worker_assets_dir}/flutter/index.html")
  openobserve_rum_application_id          = trimspace(var.app_log_openobserve_application_id) != "" ? trimspace(var.app_log_openobserve_application_id) : trimspace(var.project_name)
  openobserve_rum_service                 = trimspace(var.app_log_openobserve_service) != "" ? trimspace(var.app_log_openobserve_service) : trimspace(var.project_name)
  openobserve_rum_env                     = trimspace(var.app_log_openobserve_env) != "" ? trimspace(var.app_log_openobserve_env) : trimspace(var.deployment_environment)
  openobserve_rum_version                 = trimspace(var.app_log_openobserve_version) != "" ? trimspace(var.app_log_openobserve_version) : trimspace(var.app_build_version)
  openobserve_rum_organization_identifier = trimspace(var.app_log_openobserve_organization_identifier)
  cache_refresh_aud                       = trimspace(local.cache_refresh_auth_audience_effective)
  requested_public_html_cache_host        = lower(trimspace(var.app_public_html_edge_cache_preview_hostname))
  public_html_cache_host = (
    local.directus_content_site_key_effective == "external" &&
    lower(local.preview_hostname) == local.requested_public_html_cache_host
  ) ? lower(local.is_preview_deployment ? local.preview_hostname : local.app_hostname) : ""
  public_html_cache_options = local.public_html_cache_host == "" ? null : {
    enabled             = false
    cross_version_cache = false
  }
  public_html_worker_exports = local.public_html_cache_host == "" ? null : {
    default    = { type = "worker", cache = { enabled = false } }
    PublicHtml = { type = "worker", cache = { enabled = true } }
  }
}

resource "cloudflare_worker" "app_production" {
  account_id = var.cloudflare_account_id
  name       = local.active_worker_service_name

  observability = {
    enabled            = var.enable_worker_observability
    head_sampling_rate = var.worker_observability_head_sampling_rate
    logs = {
      enabled            = var.enable_worker_observability_logs
      head_sampling_rate = var.worker_observability_logs_head_sampling_rate
      invocation_logs    = var.enable_worker_observability_invocation_logs
    }
  }

  subdomain = {
    enabled          = var.enable_workers_dev_subdomain
    previews_enabled = var.enable_workers_dev_previews
  }
}

resource "cloudflare_worker_version" "app_production" {
  account_id = var.cloudflare_account_id
  worker_id  = cloudflare_worker.app_production.id

  depends_on = [
    terraform_data.empty_r2_media_cache_preview,
    terraform_data.empty_r2_media_cache_production,
    cloudflare_workers_deployment.channel_talk,
  ]

  compatibility_date = var.worker_compatibility_date
  compatibility_flags = local.public_html_cache_host == "" ? var.worker_compatibility_flags : distinct(concat(
    var.worker_compatibility_flags, ["cache_option_preserves_cache_control"],
  ))
  main_module   = "worker.js"
  cache_options = local.public_html_cache_options
  exports       = local.public_html_worker_exports

  modules = [
    {
      name         = "worker.js"
      content_file = local.worker_entry_file
      content_type = "application/javascript+module"
    }
  ]

  assets = {
    directory = local.worker_assets_dir
    config = {
      run_worker_first = concat(
        ["/release-metadata.json"],
        local.flutter_web_enabled ? ["/flutter", "/flutter/*"] : [],
      )
    }
  }

  bindings = [
    {
      type = "assets"
      name = "ASSETS"
    },
    {
      type = "d1"
      name = "CACHE"
      id   = local.active_d1_cache_database_id
    },
    {
      type    = "service"
      name    = "GRAPHQL"
      service = local.active_graphql_service_name
    },
    {
      type    = "service"
      name    = "SSR_FUNCTIONS"
      service = local.active_ssr_functions_service_name
    },
    {
      type        = "r2_bucket"
      name        = "MEDIA"
      bucket_name = local.active_r2_media_cache_name
    },
    {
      type = "plain_text"
      name = "ENVIRONMENT"
      text = local.active_runtime_environment
    },
    {
      type = "plain_text"
      name = "APP_AUTH_APP_SLUG"
      text = local.active_auth_gateway_app_slug
    },
    {
      type = "plain_text"
      name = "APP_AUTH_GATEWAY_URL"
      text = local.app_auth_gateway_url_effective
    },
    {
      type = "plain_text"
      name = "APP_MCP_APP_KEY"
      text = local.project_name_slug
    },
    {
      type = "plain_text"
      name = "APP_MCP_RESOURCE_URL"
      text = "${trimsuffix(local.active_auth_gateway_base_url, "/")}/mcp"
    },
    {
      type = "plain_text"
      name = "APP_MCP_ISSUER"
      text = "https://auth.suncoast.systems/realms/${local.keycloak_realm_normalized}"
    },
    {
      type = "plain_text"
      name = "APP_MCP_JWKS_URL"
      text = local.cache_refresh_auth_jwks_url_effective
    },
    {
      type = "plain_text"
      name = "APP_MCP_TOKEN_EXCHANGE_URL"
      text = local.app_mcp_token_exchange_url
    },
    {
      type = "plain_text"
      name = "FLUTTER_WEB_ORIGIN"
      text = local.flutter_web_enabled ? local.active_auth_gateway_base_url : ""
    },
    {
      type = "plain_text"
      name = "APP_GRAPHQL_WS_URL"
      text = local.app_graphql_ws_url_effective
    },
    {
      type = "plain_text"
      name = "APP_GRAPHQL_WS_SAME_ORIGIN_PROXY"
      text = tostring(var.app_graphql_ws_same_origin_proxy)
    },
    {
      type = "plain_text"
      name = "PLATFORM_NOTIFICATION_ORGANIZATION_ID"
      text = trimspace(var.platform_notification_organization_id)
    },
    {
      type = "plain_text"
      name = "PLATFORM_NOTIFICATION_APP_ID"
      text = trimspace(var.platform_notification_app_id)
    },
    {
      type = "plain_text"
      name = "DIRECTUS_GRAPHQL_ENDPOINT"
      text = var.directus_graphql_endpoint
    },
    {
      type = "plain_text"
      name = "DIRECTUS_MEDIA_PROXY_ENDPOINT"
      text = var.directus_media_proxy_endpoint
    },
    {
      type = "plain_text"
      name = "DIRECTUS_MEDIA_FETCH_IMAGE_ACTION"
      text = var.directus_media_fetch_image_action
    },
    {
      type = "plain_text"
      name = "DIRECTUS_MEDIA_FETCH_TIMEOUT_SECONDS"
      text = var.directus_media_fetch_timeout_seconds
    },
    {
      type = "plain_text"
      name = "DIRECTUS_MEDIA_FETCH_MAX_BYTES"
      text = var.directus_media_fetch_max_bytes
    },
    {
      type = "plain_text"
      name = "DIRECTUS_MEDIA_PROXY_ASSET_PATH_PREFIX"
      text = var.directus_media_proxy_asset_path_prefix
    },
    {
      type = "plain_text"
      name = "DIRECTUS_MEDIA_CACHE_CONTROL"
      text = var.directus_media_cache_control
    },
    {
      type = "plain_text"
      name = "CMS_TEMPLATE_FUNCTION_WORKER_LOADER_BINDING"
      text = var.cms_template_function_worker_loader_binding
    },
    {
      type = "plain_text"
      name = "CMS_TEMPLATE_FUNCTION_WORKER_COMPATIBILITY_DATE"
      text = var.worker_compatibility_date
    },
    {
      type = "plain_text"
      name = "CMS_TEMPLATE_FUNCTION_EXECUTION_TIMEOUT_MS"
      text = tostring(var.cms_template_function_execution_timeout_ms)
    },
    {
      type = "plain_text"
      name = "CMS_TEMPLATE_FUNCTION_LOCAL_EVAL_ENABLED"
      text = tostring(var.cms_template_function_local_eval_enabled)
    },
    {
      type = "plain_text"
      name = "CMS_TEMPLATE_FUNCTION_RUNTIME_TIMEOUT_MS"
      text = tostring(var.cms_template_function_runtime_timeout_ms)
    },
    {
      type = "plain_text"
      name = "CMS_TEMPLATE_FUNCTION_RUNTIME_MAX_RESPONSE_BYTES"
      text = tostring(var.cms_template_function_runtime_max_response_bytes)
    },
    {
      type = "plain_text"
      name = "DIRECTUS_AUTH_TOKEN_URL"
      text = local.directus_auth_token_url_effective
    },
    {
      type = "plain_text"
      name = "DIRECTUS_AUTH_SCOPE"
      text = var.directus_auth_scope
    },
    {
      type = "plain_text"
      name = "DIRECTUS_AUTH_AUDIENCE"
      text = local.directus_auth_audience_effective
    },
    {
      type = "plain_text"
      name = "DIRECTUS_TOKEN_REQUEST_MAX_ATTEMPTS"
      text = tostring(var.directus_token_request_max_attempts)
    },
    {
      type = "plain_text"
      name = "DIRECTUS_TOKEN_REQUEST_RETRY_BASE_MS"
      text = tostring(var.directus_token_request_retry_base_ms)
    },
    {
      type = "plain_text"
      name = "DIRECTUS_TOKEN_REQUEST_TIMEOUT_MS"
      text = tostring(var.directus_token_request_timeout_ms)
    },
    {
      type = "plain_text"
      name = "DIRECTUS_ALLOW_CLIENT_HEADER_AUTH_FALLBACK"
      text = var.directus_allow_client_header_auth_fallback
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CONTENT_COLLECTION"
      text = var.directus_content_collection
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CONTENT_FIELDS"
      text = var.directus_content_fields
    },
    {
      type = "plain_text"
      name = "DIRECTUS_LAYOUT_COLLECTION"
      text = var.directus_layout_collection
    },
    {
      type = "plain_text"
      name = "DIRECTUS_LAYOUT_FIELDS"
      text = var.directus_layout_fields
    },
    {
      type = "plain_text"
      name = "DIRECTUS_PAGE_LAYOUT_FIELD"
      text = var.directus_page_layout_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_LAYOUT_TEMPLATE_KEY_FIELD"
      text = var.directus_layout_template_key_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_LAYOUT_HTML_FIELD"
      text = var.directus_layout_html_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_LAYOUT_CSS_FIELD"
      text = var.directus_layout_css_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_THEME_COLLECTION"
      text = var.directus_theme_collection
    },
    {
      type = "plain_text"
      name = "DIRECTUS_THEME_FIELDS"
      text = var.directus_theme_fields
    },
    {
      type = "plain_text"
      name = "DIRECTUS_PAGE_THEME_FIELD"
      text = var.directus_page_theme_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_PAGE_THEME_MODE_FIELD"
      text = var.directus_page_theme_mode_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_PAGE_THEME_SWITCHER_POSITION_FIELD"
      text = var.directus_page_theme_switcher_position_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_PAGE_THEME_SWITCHER_DOCK_DIRECTION_FIELD"
      text = var.directus_page_theme_switcher_dock_direction_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_PAGE_GA_MEASUREMENT_ID_FIELD"
      text = var.directus_page_ga_measurement_id_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_PAGE_OPENOBSERVE_RUM_SCRIPT_URL_FIELD"
      text = var.directus_page_openobserve_rum_script_url_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_PAGE_OPENOBSERVE_RUM_CONFIG_FIELD"
      text = var.directus_page_openobserve_rum_config_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_THEME_KEY_FIELD"
      text = var.directus_theme_key_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_THEME_CSS_LIGHT_FIELD"
      text = var.directus_theme_css_light_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_THEME_CSS_DARK_FIELD"
      text = var.directus_theme_css_dark_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_THEME_CSS_FIELD"
      text = var.directus_theme_css_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CONTENT_SLUG"
      text = var.directus_content_slug
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CONTENT_SLUG_FIELD"
      text = var.directus_content_slug_field
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CONTENT_APP_ID"
      text = trimspace(var.directus_content_app_id)
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CONTENT_SITE_KEY"
      text = local.directus_content_site_key_effective
    },
    {
      type = "plain_text"
      name = "KEYCLOAK_REALM"
      text = local.keycloak_realm_normalized
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CONTENT_RELEASE_CHANNEL"
      text = local.active_content_release_channel
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CONTENT_USE_SLUG_FILTER"
      text = var.directus_content_use_slug_filter
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CACHE_KEY"
      text = var.directus_cache_key
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH"
      text = var.directus_cache_allow_runtime_refresh
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CACHE_SEED_ON_MISS"
      text = var.directus_cache_seed_on_miss
    },
    {
      type = "plain_text"
      name = "DIRECTUS_CACHE_REFRESH_MODE_DEFAULT"
      text = var.directus_cache_refresh_mode_default
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_MAX_ATTEMPTS"
      text = tostring(var.cache_refresh_max_attempts)
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_RETRY_BASE_MS"
      text = tostring(var.cache_refresh_retry_base_ms)
    },
    {
      type = "plain_text"
      name = "APP_MONITORING_SCRIPT_SRC"
      text = var.app_monitoring_script_src
    },
    {
      type = "plain_text"
      name = "APP_MONITORING_SCRIPT_INLINE"
      text = var.app_monitoring_script_inline
    },
    {
      type = "plain_text"
      name = "APP_CHANNEL_TALK_FRAME_URL"
      text = local.channel_talk_frame_url
    },
    {
      type = "plain_text"
      name = "APP_GOOGLE_ADS_CLIENT_ID"
      text = var.app_google_ads_client_id
    },
    {
      type = "plain_text"
      name = "APP_LOG_CLIENT_SERVER_ENABLED"
      text = tostring(var.app_log_client_server_enabled)
    },
    {
      type = "plain_text"
      name = "APP_LOG_CLIENT_SERVER_MIN_LEVEL"
      text = var.app_log_client_server_min_level
    },
    {
      type = "plain_text"
      name = "APP_LOG_CLIENT_SERVER_ENDPOINT"
      text = var.app_log_client_server_endpoint
    },
    {
      type = "plain_text"
      name = "APP_LOG_CLIENT_SERVER_SAMPLE_RATE"
      text = tostring(var.app_log_client_server_sample_rate)
    },
    {
      type = "plain_text"
      name = "APP_LOG_CLIENT_SERVER_BATCH_SIZE"
      text = tostring(var.app_log_client_server_batch_size)
    },
    {
      type = "plain_text"
      name = "APP_LOG_CLIENT_SERVER_FLUSH_MS"
      text = tostring(var.app_log_client_server_flush_ms)
    },
    {
      type = "plain_text"
      name = "APP_LOG_CLIENT_SERVER_MAX_QUEUE"
      text = tostring(var.app_log_client_server_max_queue)
    },
    {
      type = "plain_text"
      name = "APP_LOG_INGEST_MAX_REQUEST_BYTES"
      text = tostring(var.app_log_ingest_max_request_bytes)
    },
    {
      type = "plain_text"
      name = "APP_LOG_INGEST_MAX_EVENTS"
      text = tostring(var.app_log_ingest_max_events)
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_PROXY_URL"
      text = var.app_log_openobserve_proxy_url
    },
    {
      type = "secret_text"
      name = "APP_LOG_OPENOBSERVE_PROXY_HMAC_SECRET"
      text = var.app_log_openobserve_proxy_hmac_secret
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_RUM_ENDPOINT"
      text = var.app_log_openobserve_rum_endpoint
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_LOGS_ENDPOINT"
      text = var.app_log_openobserve_logs_endpoint
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_RUM_SCRIPT_URL"
      text = var.app_log_openobserve_rum_script_url
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_GLOBAL_ENABLED"
      text = tostring(var.app_log_openobserve_global_enabled)
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_MAX_REQUEST_BYTES"
      text = tostring(var.app_log_openobserve_max_request_bytes)
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_CLIENT_TOKEN"
      text = var.app_log_openobserve_client_token
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_APPLICATION_ID"
      text = local.openobserve_rum_application_id
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_SITE"
      text = var.app_log_openobserve_site
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_SITE_ALLOWLIST"
      text = var.app_log_openobserve_site_allowlist
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_SERVICE"
      text = local.openobserve_rum_service
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_ENV"
      text = local.openobserve_rum_env
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_VERSION"
      text = local.openobserve_rum_version
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_ORGANIZATION_IDENTIFIER"
      text = local.openobserve_rum_organization_identifier
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_API_VERSION"
      text = var.app_log_openobserve_api_version
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_INSECURE_HTTP"
      text = tostring(var.app_log_openobserve_insecure_http)
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_PROXY_RUM_PATH"
      text = var.app_log_openobserve_proxy_rum_path
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_PROXY_LOG_PATH"
      text = var.app_log_openobserve_proxy_log_path
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_BROWSER_RUM_VERSION"
      text = var.app_log_openobserve_browser_rum_version
    },
    {
      type = "plain_text"
      name = "APP_LOG_OPENOBSERVE_NPM_SDK_ENABLED"
      text = tostring(var.app_log_openobserve_npm_sdk_enabled)
    },
    {
      type = "plain_text"
      name = "APP_HTML_CACHE_CONTROL"
      text = var.app_html_cache_control
    },
    {
      type = "plain_text"
      name = "APP_HTML_CDN_CACHE_CONTROL"
      text = var.app_html_cdn_cache_control
    },
    {
      type = "plain_text"
      name = "APP_PUBLIC_HTML_EDGE_CACHE_HOST"
      text = local.public_html_cache_host
    },
    {
      type = "plain_text"
      name = "APP_PUBLIC_DISCOVERY_ORIGIN"
      text = "https://${local.is_preview_deployment ? local.preview_hostname : local.app_hostname}"
    },
    {
      type = "plain_text"
      name = "APP_PUBLIC_HTML_EDGE_MIN_STALE_WHILE_REVALIDATE_SECONDS"
      text = local.public_html_cache_host == "" ? "0" : tostring(var.app_public_html_edge_min_stale_while_revalidate_seconds)
    },
    {
      type = "plain_text"
      name = "APP_STATIC_CACHE_CONTROL"
      text = var.app_static_cache_control
    },
    {
      type = "plain_text"
      name = "APP_SERVICE_WORKER_CACHE_CONTROL"
      text = var.app_service_worker_cache_control
    },
    {
      type = "plain_text"
      name = "APP_BUILD_VERSION"
      text = var.app_build_version
    },
    {
      type = "plain_text"
      name = "APP_BUILD_COMMIT"
      text = var.app_build_commit
    },
    {
      type = "plain_text"
      name = "APP_BUILD_TIMESTAMP"
      text = var.app_build_timestamp
    },
    {
      type = "plain_text"
      name = "APP_CONTENT_VERSION_CHECK_ENABLED"
      text = var.app_content_version_check_enabled
    },
    {
      type = "plain_text"
      name = "APP_CONTENT_VERSION_ENDPOINT"
      text = var.app_content_version_endpoint
    },
    {
      type = "plain_text"
      name = "APP_CONTENT_VERSION_QUERY_PARAM"
      text = var.app_content_version_query_param
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_AUTH_ISSUER"
      text = local.cache_refresh_auth_issuer_effective
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_AUTH_AUDIENCE"
      text = local.cache_refresh_aud
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_AUTH_ALLOWED_CLIENTS"
      text = local.cache_refresh_auth_allowed_clients_effective
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_AUTH_JWKS_TIMEOUT_MS"
      text = tostring(var.cache_refresh_auth_jwks_timeout_ms)
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_AUTH_JWKS_FETCH_MAX_ATTEMPTS"
      text = tostring(var.cache_refresh_auth_jwks_fetch_max_attempts)
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_AUTH_JWKS_FETCH_RETRY_BASE_MS"
      text = tostring(var.cache_refresh_auth_jwks_fetch_retry_base_ms)
    },
    {
      type = "plain_text"
      name = "CACHE_REFRESH_AUTH_JWKS_STALE_MAX_AGE_MS"
      text = tostring(var.cache_refresh_auth_jwks_stale_max_age_ms)
    },
    {
      type = "secret_text"
      name = "DIRECTUS_CLIENT_ID"
      text = local.directus_client_id_effective
    },
    {
      type = "secret_text"
      name = "DIRECTUS_CLIENT_SECRET"
      text = local.directus_client_secret_effective
    },
    {
      type = "secret_text"
      name = "CACHE_REFRESH_AUTH_JWKS_URL"
      text = local.cache_refresh_auth_jwks_url_effective
    },
  ]

  lifecycle {
    precondition {
      condition     = can(regex("/realms/${local.keycloak_realm_normalized}(/|$)", local.directus_auth_token_url_effective))
      error_message = "directus_auth_token_url must target '/realms/${local.keycloak_realm_normalized}/...'. Current value: ${local.directus_auth_token_url_effective}"
    }
    precondition {
      condition = alltrue([
        for issuer in split(",", local.cache_refresh_auth_issuer_effective) :
        can(regex("/realms/${local.keycloak_realm_normalized}$", trimsuffix(trimspace(issuer), "/")))
      ])
      error_message = "cache_refresh_auth_issuer must target '/realms/${local.keycloak_realm_normalized}'. Current value: ${local.cache_refresh_auth_issuer_effective}"
    }
    precondition {
      condition     = fileexists(local.worker_entry_file)
      error_message = "Missing OpenNext worker entrypoint at ${local.worker_entry_file}. Build the app and copy artifacts into terraform/.open-next before terraform apply."
    }
    precondition {
      condition     = can(fileset(local.worker_assets_dir, "**")) && length(fileset(local.worker_assets_dir, "**")) > 0
      error_message = "Missing OpenNext assets at ${local.worker_assets_dir}. Build the app and copy assets into terraform/.open-next before terraform apply."
    }
    precondition {
      condition     = trimspace(local.directus_client_id_effective) != ""
      error_message = "DIRECTUS client id resolved empty. Set directus_client_id or enable Vault lookup with valid directus_client_id_vault_* settings."
    }
    precondition {
      condition     = trimspace(local.directus_client_secret_effective) != ""
      error_message = "DIRECTUS client secret resolved empty. Set directus_client_secret or enable Vault lookup with valid directus_client_secret_vault_* settings."
    }
  }
}

resource "cloudflare_workers_deployment" "app_production" {
  account_id  = var.cloudflare_account_id
  script_name = cloudflare_worker.app_production.name
  strategy    = "percentage"

  versions = [
    {
      version_id = cloudflare_worker_version.app_production.id
      percentage = 100
    }
  ]
}

resource "terraform_data" "template_function_worker_loader_deployment" {
  input = {
    account_id     = var.cloudflare_account_id
    entry_file     = local.worker_entry_file
    loader_binding = var.cms_template_function_worker_loader_binding
    script_name    = cloudflare_worker.app_production.name
    version_id     = cloudflare_worker_version.app_production.id
    cache_options  = jsonencode(local.public_html_cache_options)
    worker_exports = jsonencode(local.public_html_worker_exports)
  }

  triggers_replace = {
    deployment_id  = cloudflare_workers_deployment.app_production.id
    entry_sha256   = filesha256(local.worker_entry_file)
    loader_binding = var.cms_template_function_worker_loader_binding
    script_name    = cloudflare_worker.app_production.name
    version_id     = cloudflare_worker_version.app_production.id
  }

  depends_on = [
    cloudflare_workers_deployment.app_production,
  ]

  provisioner "local-exec" {
    interpreter = ["/bin/sh", "-c"]
    command     = "python3 scripts/deploy-worker-loader-version.py"

    environment = {
      CLOUDFLARE_ACCOUNT_ID = self.input.account_id
      CLOUDFLARE_API_TOKEN  = var.cloudflare_token
      WORKER_ENTRY_FILE     = self.input.entry_file
      WORKER_LOADER_BINDING = self.input.loader_binding
      WORKER_MAIN_MODULE    = "worker.js"
      WORKER_SCRIPT_NAME    = self.input.script_name
      WORKER_VERSION_ID     = self.input.version_id
      WORKER_CACHE_OPTIONS  = self.input.cache_options
      WORKER_EXPORTS        = self.input.worker_exports
    }
  }
}
