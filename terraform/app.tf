locals {
  app_hostname = "${var.project_name}.${var.domain}"

  worker_service_name_production = trimspace(var.worker_service_name_production) != "" ? trimspace(var.worker_service_name_production) : var.project_name
  worker_service_name_preview    = trimspace(var.worker_service_name_preview) != "" ? trimspace(var.worker_service_name_preview) : var.project_name
}

resource "cloudflare_worker_domain" "app_production" {
  count = var.manage_worker_domains ? 1 : 0

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = local.app_hostname
  service    = local.worker_service_name_production
  environment = trimspace(var.worker_domain_environment_production) != "" ? trimspace(var.worker_domain_environment_production) : null
}

resource "cloudflare_worker_domain" "app_preview" {
  count = var.manage_worker_domains && trimspace(var.worker_preview_hostname) != "" ? 1 : 0

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = trimspace(var.worker_preview_hostname)
  service    = local.worker_service_name_preview
  environment = trimspace(var.worker_domain_environment_preview) != "" ? trimspace(var.worker_domain_environment_preview) : null
}
