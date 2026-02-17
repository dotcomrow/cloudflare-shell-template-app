output "d1_cache_preview_name" {
  value       = cloudflare_d1_database.cache_preview_managed.name
  description = "Preview D1 cache database name."
}

output "d1_cache_preview_id" {
  value       = cloudflare_d1_database.cache_preview_managed.id
  description = "Preview D1 cache database UUID."
}

output "d1_cache_production_name" {
  value       = cloudflare_d1_database.cache_production_managed.name
  description = "Production D1 cache database name."
}

output "d1_cache_production_id" {
  value       = cloudflare_d1_database.cache_production_managed.id
  description = "Production D1 cache database UUID."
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
