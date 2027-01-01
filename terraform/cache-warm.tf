resource "cloudflare_workers_cron_trigger" "public_html_cache_warm" {
  count = 1

  account_id  = var.cloudflare_account_id
  script_name = cloudflare_worker.app_production.name
  schedules   = [{ cron = "*/5 * * * *" }]

  depends_on = [terraform_data.template_function_worker_loader_deployment]
}

resource "terraform_data" "public_discovery_cache_warm" {
  triggers_replace = {
    deployment = terraform_data.template_function_worker_loader_deployment.id
    hostname   = local.is_preview_deployment ? local.preview_hostname : local.app_hostname
    warmer     = filesha256("${path.module}/scripts/prime-public-html-cache.py")
  }

  depends_on = [cloudflare_workers_custom_domain.app_production, cloudflare_workers_custom_domain.app_preview,
  cloudflare_workers_route.app_production, cloudflare_workers_route.app_preview]

  provisioner "local-exec" {
    working_dir = path.module
    command     = "python3 scripts/prime-public-html-cache.py --discovery-only"
    on_failure  = continue

    environment = {
      PUBLIC_DISCOVERY_HOST = local.is_preview_deployment ? local.preview_hostname : local.app_hostname
      APP_BUILD_VERSION     = var.app_build_version
    }
  }
}

resource "terraform_data" "public_html_cache_warm" {
  count = local.public_html_cache_host == "" ? 0 : 1

  triggers_replace = {
    deployment = terraform_data.template_function_worker_loader_deployment.id
    hostname   = local.public_html_cache_host
    warmer     = filesha256("${path.module}/scripts/prime-public-html-cache.py")
  }

  depends_on = [
    cloudflare_workers_custom_domain.app_production,
    cloudflare_workers_custom_domain.app_preview,
    cloudflare_workers_route.app_production,
    cloudflare_workers_route.app_preview,
  ]

  provisioner "local-exec" {
    working_dir = path.module
    command     = "python3 scripts/prime-public-html-cache.py"
    on_failure  = continue

    environment = {
      PUBLIC_CACHE_HOST = local.public_html_cache_host
      APP_BUILD_VERSION = var.app_build_version
    }
  }
}
