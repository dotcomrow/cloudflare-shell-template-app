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

output "r2_media_cache_preview_name" {
  value       = local.r2_media_cache_preview_name
  description = "Preview R2 media cache bucket name."
}

output "r2_media_cache_production_name" {
  value       = local.r2_media_cache_production_name
  description = "Production R2 media cache bucket name."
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

output "worker_production_route_pattern" {
  value       = try(cloudflare_workers_route.app_production[0].pattern, "")
  description = "Production Worker route pattern managed by Terraform, or empty when disabled."
}

output "worker_production_route_script" {
  value       = try(cloudflare_workers_route.app_production[0].script, "")
  description = "Production Worker script bound to the route pattern, or empty when disabled."
}

output "worker_preview_route_pattern" {
  value       = try(cloudflare_workers_route.app_preview[0].pattern, "")
  description = "Preview Worker route pattern managed by Terraform, or empty when disabled."
}

output "worker_preview_route_script" {
  value       = try(cloudflare_workers_route.app_preview[0].script, "")
  description = "Preview Worker script bound to the route pattern, or empty when disabled."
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

output "active_auth_gateway_app_slug" {
  value       = local.active_auth_gateway_app_slug
  description = "Auth-gateway app slug injected into APP_AUTH_APP_SLUG for this workspace run."
}

output "worker_observability_enabled" {
  value       = var.enable_worker_observability
  description = "Whether Worker observability is enabled by Terraform."
}

output "worker_observability_logs_enabled" {
  value       = var.enable_worker_observability_logs
  description = "Whether Worker observability logs are enabled by Terraform."
}

output "worker_observability_invocation_logs_enabled" {
  value       = var.enable_worker_observability_invocation_logs
  description = "Whether Worker invocation logs are enabled by Terraform."
}

output "directus_auth_token_url_effective" {
  value       = local.directus_auth_token_url_effective
  description = "Token URL injected into the Worker (explicit variable or managed Keycloak tunnel hostname/path)."
}

output "directus_auth_audience_effective" {
  value       = local.directus_auth_audience_effective
  description = "Audience injected into DIRECTUS_AUTH_AUDIENCE (explicit variable or Vault-derived fallback)."
  sensitive   = true
}

output "directus_client_id_effective" {
  value       = local.directus_client_id_effective
  description = "Client id injected into DIRECTUS_CLIENT_ID (explicit variable or Vault-derived fallback)."
  sensitive   = true
}

output "cache_refresh_auth_jwks_url_effective" {
  value       = local.cache_refresh_auth_jwks_url_effective
  description = "JWKS URL injected into the Worker (explicit variable or derived from DIRECTUS_AUTH_TOKEN_URL)."
}

output "keycloak_auth_hostname" {
  value       = local.keycloak_auth_hostname
  description = "Keycloak auth hostname used for managed tunnel ingress/DNS."
}

output "keycloak_realm_effective" {
  value       = local.keycloak_realm_normalized
  description = "Effective Keycloak realm used for managed auth URL derivation and runtime defaults."
}

output "directus_content_site_key_effective" {
  value       = local.directus_content_site_key_effective
  description = "Effective Directus site key used for content filters and cache scoping."
}

output "cache_refresh_auth_issuer_effective" {
  value       = local.cache_refresh_auth_issuer_effective
  description = "Effective issuer used for /api/cache/refresh token validation."
}

output "keycloak_tunnel_owner_environment" {
  value       = local.keycloak_tunnel_owner_environment
  description = "Deployment environment that owns shared Keycloak tunnel resources."
}
