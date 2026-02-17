locals {
  app_hostname = "${var.project_name}.${var.domain}"

  worker_service_name_production = trimspace(var.worker_service_name_production) != "" ? trimspace(var.worker_service_name_production) : var.project_name
  worker_service_name_preview    = trimspace(var.worker_service_name_preview) != "" ? trimspace(var.worker_service_name_preview) : var.project_name
}

resource "cloudflare_workers_custom_domain" "app_production" {
  count = var.manage_worker_domains ? 1 : 0

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  domain     = local.app_hostname
  enabled    = true
  service    = local.worker_service_name_production

  depends_on = [cloudflare_workers_deployment.app_production]
}

resource "cloudflare_workers_custom_domain" "app_preview" {
  count = var.manage_worker_domains && trimspace(var.worker_preview_hostname) != "" ? 1 : 0

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  domain     = trimspace(var.worker_preview_hostname)
  enabled    = true
  service    = local.worker_service_name_preview

  depends_on = [cloudflare_workers_deployment.app_production]
}
