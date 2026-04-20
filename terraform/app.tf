locals {
  app_hostname = "${var.project_name}.${var.domain}"

  worker_service_name_production = trimspace(var.worker_service_name_production) != "" ? trimspace(var.worker_service_name_production) : var.project_name
  worker_service_name_preview    = trimspace(var.worker_service_name_preview) != "" ? trimspace(var.worker_service_name_preview) : "${var.project_name}-preview"
  preview_hostname               = trimspace(var.worker_preview_hostname) != "" ? trimspace(var.worker_preview_hostname) : "${local.worker_service_name_preview}.${var.domain}"

  deployment_environment      = lower(trimspace(var.deployment_environment))
  is_preview_deployment       = local.deployment_environment == "preview"
  active_worker_service_name  = local.is_preview_deployment ? local.worker_service_name_preview : local.worker_service_name_production
  active_runtime_environment  = local.is_preview_deployment ? "dev" : "prod"
  active_content_release_channel = local.is_preview_deployment ? "preview" : "prod"
  active_auth_gateway_app_slug = local.is_preview_deployment ? "shell" : "shell-prod"
  active_graphql_service_name = local.is_preview_deployment ? var.graphql_service_name_preview : var.graphql_service_name_production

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
