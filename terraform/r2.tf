resource "aws_s3_bucket" "media_cache_preview" {
  provider = aws.r2
  count    = var.manage_r2_resources ? 1 : 0

  bucket        = local.effective_r2_dev_media_cache_name
  force_destroy = true

  lifecycle {
    precondition {
      condition     = trimspace(var.r2_access_key_id) != "" && trimspace(var.r2_secret_access_key) != ""
      error_message = "r2_access_key_id and r2_secret_access_key must be set when manage_r2_resources=true."
    }
  }
}

resource "aws_s3_bucket" "media_cache_production" {
  provider = aws.r2
  count    = var.manage_r2_resources ? 1 : 0

  bucket        = local.effective_r2_prod_media_cache_name
  force_destroy = true

  lifecycle {
    precondition {
      condition     = trimspace(var.r2_access_key_id) != "" && trimspace(var.r2_secret_access_key) != ""
      error_message = "r2_access_key_id and r2_secret_access_key must be set when manage_r2_resources=true."
    }
  }
}

locals {
  r2_media_cache_preview_name    = var.manage_r2_resources ? aws_s3_bucket.media_cache_preview[0].bucket : local.effective_r2_dev_media_cache_name
  r2_media_cache_production_name = var.manage_r2_resources ? aws_s3_bucket.media_cache_production[0].bucket : local.effective_r2_prod_media_cache_name
  active_r2_media_cache_name     = local.is_preview_deployment ? local.r2_media_cache_preview_name : local.r2_media_cache_production_name
}
