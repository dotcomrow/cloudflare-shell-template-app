resource "cloudflare_d1_database" "cache_preview" {
  account_id = var.cloudflare_account_id
  name       = var.d1_dev_cache_name
}

resource "cloudflare_d1_database" "cache_production" {
  account_id = var.cloudflare_account_id
  name       = var.d1_prod_cache_name
}
