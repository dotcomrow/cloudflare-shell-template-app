provider "vault" {
  address   = var.vault_addr != "" ? var.vault_addr : null
  token     = var.vault_token != "" ? var.vault_token : null
  namespace = var.vault_namespace != "" ? var.vault_namespace : null
}

locals {
  directus_content_site_key_normalized = local.directus_content_site_key_effective
  directus_client_id_vault_name_effective = replace(
    trimspace(var.directus_client_id_vault_name_template),
    "{site_key}",
    local.directus_content_site_key_normalized,
  )
  directus_client_secret_vault_name_effective = replace(
    trimspace(var.directus_client_secret_vault_name_template),
    "{site_key}",
    local.directus_content_site_key_normalized,
  )
}

data "vault_kv_secret_v2" "graphql_api_client_id" {
  count = var.cache_refresh_auth_audience_lookup_from_vault ? 1 : 0

  mount = var.cache_refresh_auth_audience_vault_mount
  name  = var.cache_refresh_auth_audience_vault_name
}

data "vault_kv_secret_v2" "directus_client_id" {
  count = var.directus_client_lookup_from_vault ? 1 : 0

  mount = var.directus_client_id_vault_mount
  name  = local.directus_client_id_vault_name_effective
}

data "vault_kv_secret_v2" "directus_client_secret" {
  count = var.directus_client_lookup_from_vault ? 1 : 0

  mount = var.directus_client_secret_vault_mount
  name  = local.directus_client_secret_vault_name_effective
}

data "vault_kv_secret_v2" "openobserve_sourcemap_upload_auth_token" {
  count = (
    var.openobserve_sourcemap_upload_enabled &&
    var.openobserve_sourcemap_upload_auth_token_lookup_from_vault
  ) ? 1 : 0

  mount = var.openobserve_sourcemap_upload_auth_token_vault_mount
  name  = var.openobserve_sourcemap_upload_auth_token_vault_name
}

locals {
  cache_refresh_auth_audience_effective = var.cache_refresh_auth_audience_lookup_from_vault ? trimspace(
    try(
      data.vault_kv_secret_v2.graphql_api_client_id[0].data[var.cache_refresh_auth_audience_vault_field],
      "",
    )
  ) : trimspace(var.cache_refresh_auth_audience)
  directus_auth_audience_effective = var.cache_refresh_auth_audience_lookup_from_vault ? local.cache_refresh_auth_audience_effective : (
    trimspace(var.directus_auth_audience) != "" ? trimspace(var.directus_auth_audience) : trimspace(var.cache_refresh_auth_audience)
  )
  directus_client_id_effective = var.directus_client_lookup_from_vault ? trimspace(
    try(
      data.vault_kv_secret_v2.directus_client_id[0].data[var.directus_client_id_vault_field],
      "",
    )
  ) : trimspace(var.directus_client_id)
  directus_client_secret_effective = var.directus_client_lookup_from_vault ? trimspace(
    try(
      data.vault_kv_secret_v2.directus_client_secret[0].data[var.directus_client_secret_vault_field],
      "",
    )
  ) : trimspace(var.directus_client_secret)
  openobserve_sourcemap_upload_auth_token_effective = (
    var.openobserve_sourcemap_upload_enabled &&
    var.openobserve_sourcemap_upload_auth_token_lookup_from_vault
  ) ? trimspace(
    try(
      data.vault_kv_secret_v2.openobserve_sourcemap_upload_auth_token[0].data[var.openobserve_sourcemap_upload_auth_token_vault_field],
      "",
    )
  ) : trimspace(var.openobserve_sourcemap_upload_auth_token)
}
