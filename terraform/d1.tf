data "cloudflare_d1_databases" "cache_preview" {
  account_id = var.cloudflare_account_id
  name       = var.d1_dev_cache_name
  max_items  = 2
}

data "cloudflare_d1_databases" "cache_production" {
  account_id = var.cloudflare_account_id
  name       = var.d1_prod_cache_name
  max_items  = 2
}

locals {
  d1_cache_preview    = one(data.cloudflare_d1_databases.cache_preview.result)
  d1_cache_production = one(data.cloudflare_d1_databases.cache_production.result)
}
