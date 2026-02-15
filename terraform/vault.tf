provider "vault" {
  address   = var.vault_addr != "" ? var.vault_addr : null
  token     = var.vault_token != "" ? var.vault_token : null
  namespace = var.vault_namespace != "" ? var.vault_namespace : null
}

data "vault_kv_secret_v2" "graphql_api_client_id" {
  count = var.cache_refresh_auth_audience_lookup_from_vault && trimspace(var.cache_refresh_auth_audience) == "" ? 1 : 0

  mount = var.cache_refresh_auth_audience_vault_mount
  name  = var.cache_refresh_auth_audience_vault_name
}

locals {
  cache_refresh_auth_audience_effective = trimspace(var.cache_refresh_auth_audience) != "" ? trimspace(var.cache_refresh_auth_audience) : trimspace(
    try(
      data.vault_kv_secret_v2.graphql_api_client_id[0].data[var.cache_refresh_auth_audience_vault_field],
      "",
    )
  )
}
