data "cloudflare_d1_databases" "cache_preview_lookup" {
  account_id = var.cloudflare_account_id
  name       = var.d1_dev_cache_name
  max_items  = 2
}

data "cloudflare_d1_databases" "cache_production_lookup" {
  account_id = var.cloudflare_account_id
  name       = var.d1_prod_cache_name
  max_items  = 2
}

locals {
  d1_cache_preview_lookup    = one(data.cloudflare_d1_databases.cache_preview_lookup.result)
  d1_cache_production_lookup = one(data.cloudflare_d1_databases.cache_production_lookup.result)
}

resource "cloudflare_d1_database" "cache_preview_managed" {
  account_id = var.cloudflare_account_id
  name       = var.d1_dev_cache_name
}

resource "cloudflare_d1_database" "cache_production_managed" {
  account_id = var.cloudflare_account_id
  name       = var.d1_prod_cache_name
}

import {
  to = cloudflare_d1_database.cache_preview_managed
  id = "${var.cloudflare_account_id}/${local.d1_cache_preview_lookup.id}"
}

import {
  to = cloudflare_d1_database.cache_production_managed
  id = "${var.cloudflare_account_id}/${local.d1_cache_production_lookup.id}"
}
