output "d1_cache_preview_name" {
  value       = local.d1_cache_preview_name
  description = "Preview D1 cache database name."
}

output "d1_cache_preview_id" {
  value       = local.d1_cache_preview_id
  description = "Preview D1 cache database UUID."
}

output "d1_cache_production_name" {
  value       = local.d1_cache_production_name
  description = "Production D1 cache database name."
}

output "d1_cache_production_id" {
  value       = local.d1_cache_production_id
  description = "Production D1 cache database UUID."
}

output "worker_production_hostname" {
  value       = try(cloudflare_workers_custom_domain.app_production[0].hostname, "")
  description = "Production custom domain hostname mapped to the Worker service."
}

output "worker_production_service" {
  value       = try(cloudflare_workers_custom_domain.app_production[0].service, "")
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
  description = "Latest Worker version id uploaded by Terraform for the active deployment environment."
}

output "active_deployment_environment" {
  value       = local.deployment_environment
  description = "Active deployment environment for this workspace (preview or production)."
}

output "active_worker_service" {
  value       = local.active_worker_service_name
  description = "Worker service name targeted by this workspace run."
}
