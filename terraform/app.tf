locals {
  app_hostname = trimspace(var.worker_production_hostname) != "" ? trimspace(var.worker_production_hostname) : "${var.project_name}.${var.domain}"

  worker_service_name_production = trimspace(var.worker_service_name_production) != "" ? trimspace(var.worker_service_name_production) : var.project_name
  worker_service_name_preview    = trimspace(var.worker_service_name_preview) != "" ? trimspace(var.worker_service_name_preview) : "${var.project_name}-preview"
  preview_hostname               = trimspace(var.worker_preview_hostname) != "" ? trimspace(var.worker_preview_hostname) : "${local.worker_service_name_preview}.${var.domain}"

  # Normalize project name for Cloudflare resource names in template-generated repos.
  project_name_slug_source    = lower(trimspace(var.project_name))
  project_name_slug_sanitized = replace(local.project_name_slug_source, "/[^a-z0-9-]/", "-")
  project_name_slug_collapsed = replace(local.project_name_slug_sanitized, "/-+/", "-")
  project_name_slug_trimmed   = replace(replace(local.project_name_slug_collapsed, "/^-+/", ""), "/-+$/", "")
  project_name_slug_base      = local.project_name_slug_trimmed != "" ? local.project_name_slug_trimmed : "app"
  project_name_slug_limited   = substr(local.project_name_slug_base, 0, min(length(local.project_name_slug_base), 46))
  project_name_slug           = replace(local.project_name_slug_limited, "/-+$/", "")
  default_app_auth_app_slug_production = local.project_name_slug
  default_app_auth_app_slug_preview    = "${local.project_name_slug}-preview"
  app_auth_app_slug_production_effective = trimspace(var.app_auth_app_slug_production) != "" ? trimspace(var.app_auth_app_slug_production) : local.default_app_auth_app_slug_production
  app_auth_app_slug_preview_effective    = trimspace(var.app_auth_app_slug_preview) != "" ? trimspace(var.app_auth_app_slug_preview) : local.default_app_auth_app_slug_preview
  default_app_auth_base_url_production   = "https://${local.app_hostname}"
  default_app_auth_base_url_preview      = "https://${local.preview_hostname}"
  app_auth_base_url_production_effective = trimspace(var.app_auth_base_url_production) != "" ? trimspace(var.app_auth_base_url_production) : local.default_app_auth_base_url_production
  app_auth_base_url_preview_effective    = trimspace(var.app_auth_base_url_preview) != "" ? trimspace(var.app_auth_base_url_preview) : local.default_app_auth_base_url_preview
  default_app_auth_gateway_url           = local.keycloak_realm_normalized == "internal" ? "https://login-internal.suncoast.systems" : "https://login.suncoast.systems"
  app_auth_gateway_url_effective         = trimspace(var.app_auth_gateway_url) != "" ? trimspace(var.app_auth_gateway_url) : local.default_app_auth_gateway_url
  default_app_mcp_exchange_origin        = local.keycloak_realm_normalized == "internal" ? "https://login-internal-origin.suncoast.systems" : "https://login-origin.suncoast.systems"
  app_mcp_token_exchange_url = (
    trimsuffix(local.app_auth_gateway_url_effective, "/") == local.default_app_auth_gateway_url
    ? "${local.default_app_mcp_exchange_origin}/v1/auth/token-exchange"
    : ""
  )
  app_auth_gateway_admin_url_effective   = trimspace(var.app_auth_gateway_admin_url) != "" ? trimspace(var.app_auth_gateway_admin_url) : local.default_app_auth_gateway_url

  default_d1_dev_cache_name         = "${local.project_name_slug}-dev-cache"
  default_d1_prod_cache_name        = "${local.project_name_slug}-prod-cache"
  default_r2_dev_media_cache_name   = "${local.project_name_slug}-dev-media-cache"
  default_r2_prod_media_cache_name  = "${local.project_name_slug}-prod-media-cache"
  effective_d1_dev_cache_name       = trimspace(var.d1_dev_cache_name) != "" ? trimspace(var.d1_dev_cache_name) : local.default_d1_dev_cache_name
  effective_d1_prod_cache_name      = trimspace(var.d1_prod_cache_name) != "" ? trimspace(var.d1_prod_cache_name) : local.default_d1_prod_cache_name
  effective_r2_dev_media_cache_name = trimspace(var.r2_dev_media_cache_name) != "" ? trimspace(var.r2_dev_media_cache_name) : local.default_r2_dev_media_cache_name
  effective_r2_prod_media_cache_name  = trimspace(var.r2_prod_media_cache_name) != "" ? trimspace(var.r2_prod_media_cache_name) : local.default_r2_prod_media_cache_name

  deployment_environment      = lower(trimspace(var.deployment_environment))
  is_preview_deployment       = local.deployment_environment == "preview"
  active_worker_service_name  = local.is_preview_deployment ? local.worker_service_name_preview : local.worker_service_name_production
  active_runtime_environment  = local.is_preview_deployment ? "dev" : "prod"
  active_content_release_channel = local.is_preview_deployment ? "preview" : "prod"
  active_auth_gateway_app_slug = local.is_preview_deployment ? local.app_auth_app_slug_preview_effective : local.app_auth_app_slug_production_effective
  active_auth_gateway_base_url = local.is_preview_deployment ? local.app_auth_base_url_preview_effective : local.app_auth_base_url_production_effective
  active_graphql_service_name = local.is_preview_deployment ? var.graphql_service_name_preview : var.graphql_service_name_production
  active_ssr_functions_service_name = local.is_preview_deployment ? var.ssr_functions_service_name_preview : var.ssr_functions_service_name_production
  default_graphql_ws_hostname = "${replace(local.active_graphql_service_name, "/-(prod|dev)$/", ".$1")}.${var.domain}"
  app_graphql_ws_url_effective = trimspace(var.app_graphql_ws_url) != "" ? trimspace(var.app_graphql_ws_url) : "wss://${local.default_graphql_ws_hostname}/graphql"

  app_route_pattern     = trimspace(var.worker_production_route_pattern) != "" ? trimspace(var.worker_production_route_pattern) : (trimspace(var.worker_domain_environment_production) != "" ? trimspace(var.worker_domain_environment_production) : "${local.app_hostname}/*")
  preview_route_pattern = trimspace(var.worker_preview_route_pattern) != "" ? trimspace(var.worker_preview_route_pattern) : (trimspace(var.worker_domain_environment_preview) != "" ? trimspace(var.worker_domain_environment_preview) : "${local.preview_hostname}/*")
}

resource "cloudflare_workers_custom_domain" "app_production" {
  count = var.manage_worker_domains && !local.is_preview_deployment ? 1 : 0

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = local.app_hostname
  service    = cloudflare_worker.app_production.name

  depends_on = [cloudflare_workers_deployment.app_production]
}

resource "cloudflare_workers_custom_domain" "app_preview" {
  count = var.manage_worker_domains && local.is_preview_deployment ? 1 : 0

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = local.preview_hostname
  service    = cloudflare_worker.app_production.name

  depends_on = [cloudflare_workers_deployment.app_production]
}

resource "cloudflare_workers_route" "app_production" {
  count = var.manage_worker_routes && !local.is_preview_deployment ? 1 : 0

  zone_id = var.cloudflare_zone_id
  pattern = local.app_route_pattern
  script  = cloudflare_worker.app_production.name

  depends_on = [cloudflare_workers_deployment.app_production]
}

resource "cloudflare_workers_route" "app_preview" {
  count = var.manage_worker_routes && local.is_preview_deployment ? 1 : 0

  zone_id = var.cloudflare_zone_id
  pattern = local.preview_route_pattern
  script  = cloudflare_worker.app_production.name

  depends_on = [cloudflare_workers_deployment.app_production]
}
