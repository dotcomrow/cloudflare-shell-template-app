resource "aws_s3_bucket" "media_cache_preview" {
  provider = aws.r2
  count    = var.manage_r2_resources ? 1 : 0

  bucket = local.effective_r2_dev_media_cache_name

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

  bucket = local.effective_r2_prod_media_cache_name

  lifecycle {
    precondition {
      condition     = local.r2_access_key_id_effective != "" && local.r2_secret_access_key_effective != ""
      error_message = "r2_access_key_id must be set when manage_r2_resources=true. r2_secret_access_key is optional when cloudflare_token is set because Terraform derives the R2 secret from cloudflare_token."
    }
  }
}

resource "terraform_data" "empty_r2_media_cache_preview" {
  count = var.manage_r2_resources ? 1 : 0

  input = {
    account_id       = var.cloudflare_account_id
    bucket_name      = aws_s3_bucket.media_cache_preview[0].bucket
    cloudflare_token = var.cloudflare_token
  }

  depends_on = [aws_s3_bucket.media_cache_preview]

  provisioner "local-exec" {
    when        = destroy
    interpreter = ["/bin/sh", "-c"]
    command     = "python3 scripts/empty-r2-bucket.py"

    environment = {
      CLOUDFLARE_ACCOUNT_ID = self.input.account_id
      CLOUDFLARE_API_TOKEN  = self.input.cloudflare_token
      R2_BUCKET_NAME        = self.input.bucket_name
    }
  }
}

resource "terraform_data" "empty_r2_media_cache_production" {
  count = var.manage_r2_resources ? 1 : 0

  input = {
    account_id       = var.cloudflare_account_id
    bucket_name      = aws_s3_bucket.media_cache_production[0].bucket
    cloudflare_token = var.cloudflare_token
  }

  depends_on = [aws_s3_bucket.media_cache_production]

  provisioner "local-exec" {
    when        = destroy
    interpreter = ["/bin/sh", "-c"]
    command     = "python3 scripts/empty-r2-bucket.py"

    environment = {
      CLOUDFLARE_ACCOUNT_ID = self.input.account_id
      CLOUDFLARE_API_TOKEN  = self.input.cloudflare_token
      R2_BUCKET_NAME        = self.input.bucket_name
    }
  }
}

locals {
  r2_media_cache_preview_name    = var.manage_r2_resources ? aws_s3_bucket.media_cache_preview[0].bucket : local.effective_r2_dev_media_cache_name
  r2_media_cache_production_name = var.manage_r2_resources ? aws_s3_bucket.media_cache_production[0].bucket : local.effective_r2_prod_media_cache_name
  active_r2_media_cache_name     = local.is_preview_deployment ? local.r2_media_cache_preview_name : local.r2_media_cache_production_name
}
