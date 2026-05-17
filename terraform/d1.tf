data "cloudflare_d1_databases" "cache_preview_lookup" {
  count      = var.manage_d1_resources ? 0 : 1
  account_id = var.cloudflare_account_id
  name       = local.effective_d1_dev_cache_name
  max_items  = 2
}

data "cloudflare_d1_databases" "cache_production_lookup" {
  count      = var.manage_d1_resources ? 0 : 1
  account_id = var.cloudflare_account_id
  name       = local.effective_d1_prod_cache_name
  max_items  = 2
}

resource "cloudflare_d1_database" "cache_preview" {
  count      = var.manage_d1_resources ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = local.effective_d1_dev_cache_name
  read_replication = {
    mode = var.d1_dev_read_replication_mode
  }
}

resource "cloudflare_d1_database" "cache_production" {
  count      = var.manage_d1_resources ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = local.effective_d1_prod_cache_name
  read_replication = {
    mode = var.d1_prod_read_replication_mode
  }
}

locals {
  d1_cache_preview_id       = var.manage_d1_resources ? cloudflare_d1_database.cache_preview[0].id : try(one(data.cloudflare_d1_databases.cache_preview_lookup[0].result).id, null)
  d1_cache_preview_name     = var.manage_d1_resources ? cloudflare_d1_database.cache_preview[0].name : try(one(data.cloudflare_d1_databases.cache_preview_lookup[0].result).name, null)
  d1_cache_production_id    = var.manage_d1_resources ? cloudflare_d1_database.cache_production[0].id : try(one(data.cloudflare_d1_databases.cache_production_lookup[0].result).id, null)
  d1_cache_production_name  = var.manage_d1_resources ? cloudflare_d1_database.cache_production[0].name : try(one(data.cloudflare_d1_databases.cache_production_lookup[0].result).name, null)
  active_d1_cache_database_id = local.is_preview_deployment ? local.d1_cache_preview_id : local.d1_cache_production_id
}

moved {
  from = cloudflare_d1_database.cache_preview
  to   = cloudflare_d1_database.cache_preview[0]
}

moved {
  from = cloudflare_d1_database.cache_production
  to   = cloudflare_d1_database.cache_production[0]
}
