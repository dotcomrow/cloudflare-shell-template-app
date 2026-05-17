locals {
  keycloak_realm_normalized = lower(trimspace(var.keycloak_realm))

  default_keycloak_auth_token_path = "/realms/${local.keycloak_realm_normalized}/protocol/openid-connect/token"
  default_keycloak_auth_jwks_path  = "/realms/${local.keycloak_realm_normalized}/protocol/openid-connect/certs"
  keycloak_auth_token_path_effective = trimspace(var.keycloak_auth_token_path) != "" ? trimspace(var.keycloak_auth_token_path) : local.default_keycloak_auth_token_path
  keycloak_auth_jwks_path_effective  = trimspace(var.keycloak_auth_jwks_path) != "" ? trimspace(var.keycloak_auth_jwks_path) : local.default_keycloak_auth_jwks_path
  directus_content_site_key_effective = trimspace(var.directus_content_site_key) != "" ? lower(trimspace(var.directus_content_site_key)) : local.keycloak_realm_normalized
  cache_refresh_auth_allowed_clients_effective = trimspace(var.cache_refresh_auth_allowed_clients) != "" ? trimspace(var.cache_refresh_auth_allowed_clients) : "cms-site-${local.keycloak_realm_normalized}"

  keycloak_auth_dns_name_trimmed = trimspace(var.keycloak_auth_dns_name)
  keycloak_auth_hostname = (
    can(regex("\\.", local.keycloak_auth_dns_name_trimmed))
    ? local.keycloak_auth_dns_name_trimmed
    : "${local.keycloak_auth_dns_name_trimmed}.${var.domain}"
  )

  keycloak_tunnel_id_trimmed      = trimspace(var.keycloak_tunnel_id)
  keycloak_tunnel_service_trimmed = trimspace(var.keycloak_tunnel_service)

  keycloak_tunnel_owner_environment = lower(trimspace(var.keycloak_tunnel_shared_owner_environment))
  is_keycloak_tunnel_owner          = local.deployment_environment == local.keycloak_tunnel_owner_environment

  manage_shared_keycloak_auth_dns    = var.manage_keycloak_auth_dns_record && local.is_keycloak_tunnel_owner
  manage_shared_keycloak_tunnel_conf = var.manage_keycloak_tunnel_config && local.is_keycloak_tunnel_owner

  managed_directus_auth_token_url   = "https://${local.keycloak_auth_hostname}${local.keycloak_auth_token_path_effective}"
  directus_auth_token_url_effective = trimspace(var.directus_auth_token_url) != "" ? trimspace(var.directus_auth_token_url) : local.managed_directus_auth_token_url
  cache_refresh_auth_issuer_trimmed = trimsuffix(trimspace(var.cache_refresh_auth_issuer), "/")
  managed_cache_refresh_auth_issuer = "https://${local.keycloak_auth_hostname}/realms/${local.keycloak_realm_normalized}"
  cache_refresh_auth_issuer_effective = local.cache_refresh_auth_issuer_trimmed != "" ? local.cache_refresh_auth_issuer_trimmed : local.managed_cache_refresh_auth_issuer
  managed_cache_refresh_auth_jwks_url = "https://${local.keycloak_auth_hostname}${local.keycloak_auth_jwks_path_effective}"
  derived_cache_refresh_auth_jwks_url_from_issuer = (
    can(regex("^https?://", local.cache_refresh_auth_issuer_effective))
    ? "${local.cache_refresh_auth_issuer_effective}/protocol/openid-connect/certs"
    : ""
  )
  derived_cache_refresh_auth_jwks_url = (
    can(regex("/token(\\?.*)?$", local.directus_auth_token_url_effective))
    ? replace(local.directus_auth_token_url_effective, "/token", "/certs")
    : local.managed_cache_refresh_auth_jwks_url
  )
  cache_refresh_auth_jwks_url_effective = trimspace(var.cache_refresh_auth_jwks_url) != "" ? trimspace(var.cache_refresh_auth_jwks_url) : (
    local.derived_cache_refresh_auth_jwks_url_from_issuer != "" ? local.derived_cache_refresh_auth_jwks_url_from_issuer : local.derived_cache_refresh_auth_jwks_url
  )
}

resource "cloudflare_dns_record" "keycloak_auth_origin" {
  count = local.manage_shared_keycloak_auth_dns ? 1 : 0

  zone_id = var.cloudflare_zone_id
  name    = local.keycloak_auth_dns_name_trimmed
  type    = "CNAME"
  content = "${local.keycloak_tunnel_id_trimmed}.cfargotunnel.com"
  proxied = true
  ttl     = 1
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "keycloak_auth" {
  count = local.manage_shared_keycloak_tunnel_conf ? 1 : 0

  account_id = var.cloudflare_account_id
  tunnel_id  = local.keycloak_tunnel_id_trimmed

  config = {
    ingress = [
      {
        hostname = local.keycloak_auth_hostname
        service  = local.keycloak_tunnel_service_trimmed
      },
      {
        service = "http_status:404"
      }
    ]
  }

  depends_on = [cloudflare_dns_record.keycloak_auth_origin]
}
