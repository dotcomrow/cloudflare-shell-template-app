locals {
  app_hostname = "${var.project_name}.${var.domain}"

  worker_service_name_production = trimspace(var.worker_service_name_production) != "" ? trimspace(var.worker_service_name_production) : var.project_name
  worker_service_name_preview    = trimspace(var.worker_service_name_preview) != "" ? trimspace(var.worker_service_name_preview) : var.project_name
}

resource "cloudflare_worker_domain" "app_production" {
  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = local.app_hostname
  service    = local.worker_service_name_production
  environment = "production"
}

resource "cloudflare_worker_domain" "app_preview" {
  count = trimspace(var.worker_preview_hostname) == "" ? 0 : 1

  account_id = var.cloudflare_account_id
  zone_id    = var.cloudflare_zone_id
  hostname   = trimspace(var.worker_preview_hostname)
  service    = local.worker_service_name_preview
  environment = "preview"
}
