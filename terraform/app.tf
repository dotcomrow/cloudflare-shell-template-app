locals {
  app_hostname = "${var.project_name}.${var.domain}"

  worker_service_name_production = trimspace(var.worker_service_name_production) != "" ? trimspace(var.worker_service_name_production) : var.project_name
  worker_service_name_preview    = trimspace(var.worker_service_name_preview) != "" ? trimspace(var.worker_service_name_preview) : var.project_name
}

resource "cloudflare_workers_custom_domain" "app_production" {
  count = var.manage_worker_domains ? 1 : 0

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = local.app_hostname
  service    = cloudflare_worker.app_production.name

  depends_on = [cloudflare_workers_deployment.app_production]
}

resource "cloudflare_workers_custom_domain" "app_preview" {
  count = var.manage_worker_domains && trimspace(var.worker_preview_hostname) != "" ? 1 : 0

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = trimspace(var.worker_preview_hostname)
  service    = local.worker_service_name_preview

  depends_on = [cloudflare_workers_deployment.app_production]
}
