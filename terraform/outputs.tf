output "d1_cache_preview_name" {
  value       = cloudflare_d1_database.cache_preview.name
  description = "Preview D1 cache database name."
}

output "d1_cache_preview_id" {
  value       = cloudflare_d1_database.cache_preview.id
  description = "Preview D1 cache database UUID."
}

output "d1_cache_production_name" {
  value       = cloudflare_d1_database.cache_production.name
  description = "Production D1 cache database name."
}

output "d1_cache_production_id" {
  value       = cloudflare_d1_database.cache_production.id
  description = "Production D1 cache database UUID."
}
