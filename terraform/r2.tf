resource "terraform_data" "empty_r2_media_cache_preview" {
  count = var.manage_r2_resources ? 1 : 0

  input = {
    account_id       = var.cloudflare_account_id
    bucket_name      = local.effective_r2_dev_media_cache_name
    cloudflare_token = var.cloudflare_token
  }

  provisioner "local-exec" {
    interpreter = ["/bin/sh", "-c"]
    command     = "python3 scripts/empty-r2-bucket.py ensure"

    environment = {
      CLOUDFLARE_ACCOUNT_ID = self.input.account_id
      CLOUDFLARE_API_TOKEN  = self.input.cloudflare_token
      R2_BUCKET_NAME        = self.input.bucket_name
    }
  }

  provisioner "local-exec" {
    when        = destroy
    interpreter = ["/bin/sh", "-c"]
    command     = "python3 scripts/empty-r2-bucket.py destroy"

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
    bucket_name      = local.effective_r2_prod_media_cache_name
    cloudflare_token = var.cloudflare_token
  }

  provisioner "local-exec" {
    interpreter = ["/bin/sh", "-c"]
    command     = "python3 scripts/empty-r2-bucket.py ensure"

    environment = {
      CLOUDFLARE_ACCOUNT_ID = self.input.account_id
      CLOUDFLARE_API_TOKEN  = self.input.cloudflare_token
      R2_BUCKET_NAME        = self.input.bucket_name
    }
  }

  provisioner "local-exec" {
    when        = destroy
    interpreter = ["/bin/sh", "-c"]
    command     = "python3 scripts/empty-r2-bucket.py destroy"

    environment = {
      CLOUDFLARE_ACCOUNT_ID = self.input.account_id
      CLOUDFLARE_API_TOKEN  = self.input.cloudflare_token
      R2_BUCKET_NAME        = self.input.bucket_name
    }
  }
}

locals {
  r2_media_cache_preview_name    = local.effective_r2_dev_media_cache_name
  r2_media_cache_production_name = local.effective_r2_prod_media_cache_name
  active_r2_media_cache_name     = local.is_preview_deployment ? local.r2_media_cache_preview_name : local.r2_media_cache_production_name
}
