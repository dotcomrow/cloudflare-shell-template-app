resource "cloudflare_r2_bucket" "media_cache_preview" {
  count      = var.manage_r2_resources ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = local.effective_r2_dev_media_cache_name

  lifecycle {
    prevent_destroy = var.r2_prevent_destroy
  }
}

resource "cloudflare_r2_bucket" "media_cache_production" {
  count      = var.manage_r2_resources ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = local.effective_r2_prod_media_cache_name

  lifecycle {
    prevent_destroy = var.r2_prevent_destroy
  }
}

locals {
  r2_media_cache_preview_name    = var.manage_r2_resources ? cloudflare_r2_bucket.media_cache_preview[0].name : local.effective_r2_dev_media_cache_name
  r2_media_cache_production_name = var.manage_r2_resources ? cloudflare_r2_bucket.media_cache_production[0].name : local.effective_r2_prod_media_cache_name
  active_r2_media_cache_name     = local.is_preview_deployment ? local.r2_media_cache_preview_name : local.r2_media_cache_production_name
}
