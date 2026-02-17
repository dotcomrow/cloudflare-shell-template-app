output "d1_cache_preview_name" {
  value       = local.d1_cache_preview.name
  description = "Preview D1 cache database name (looked up by name)."
}

output "d1_cache_preview_id" {
  value       = local.d1_cache_preview.id
  description = "Preview D1 cache database UUID (looked up by name)."
}

output "d1_cache_production_name" {
  value       = local.d1_cache_production.name
  description = "Production D1 cache database name (looked up by name)."
}

output "d1_cache_production_id" {
  value       = local.d1_cache_production.id
  description = "Production D1 cache database UUID (looked up by name)."
}

output "worker_production_hostname" {
  value       = try(cloudflare_workers_custom_domain.app_production[0].hostname, "")
  description = "Production custom domain hostname mapped to the Worker service."
}

output "worker_production_service" {
  value       = try(cloudflare_workers_custom_domain.app_production[0].service, local.worker_service_name_production)
  description = "Production Worker service name used for custom domain mapping."
}

output "worker_preview_hostname" {
  value       = try(cloudflare_workers_custom_domain.app_preview[0].hostname, "")
  description = "Preview custom domain hostname mapped to the Worker service, or empty when disabled."
}

output "worker_preview_service" {
  value       = try(cloudflare_workers_custom_domain.app_preview[0].service, "")
  description = "Preview Worker service name used for custom domain mapping, or empty when disabled."
}

output "worker_production_version_id" {
  value       = cloudflare_worker_version.app_production.id
  description = "Latest production Worker version id uploaded by Terraform."
}
