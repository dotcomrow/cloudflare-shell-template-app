resource "aws_s3_bucket" "media_cache_preview" {
  provider = aws.r2
  count    = var.manage_r2_resources ? 1 : 0

  bucket        = local.effective_r2_dev_media_cache_name
  force_destroy = true

  lifecycle {
    precondition {
      condition     = local.r2_access_key_id_effective != "" && local.r2_secret_access_key_effective != ""
      error_message = "r2_access_key_id must be set when manage_r2_resources=true. r2_secret_access_key is optional when cloudflare_token is set because Terraform derives the R2 secret from cloudflare_token."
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
      condition     = local.r2_access_key_id_effective != "" && local.r2_secret_access_key_effective != ""
      error_message = "r2_access_key_id must be set when manage_r2_resources=true. r2_secret_access_key is optional when cloudflare_token is set because Terraform derives the R2 secret from cloudflare_token."
    }
  }
}

locals {
  r2_media_cache_preview_name    = var.manage_r2_resources ? aws_s3_bucket.media_cache_preview[0].bucket : local.effective_r2_dev_media_cache_name
  r2_media_cache_production_name = var.manage_r2_resources ? aws_s3_bucket.media_cache_production[0].bucket : local.effective_r2_prod_media_cache_name
  active_r2_media_cache_name     = local.is_preview_deployment ? local.r2_media_cache_preview_name : local.r2_media_cache_production_name
}
