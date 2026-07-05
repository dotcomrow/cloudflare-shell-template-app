terraform {
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = ">= 5.11.0, < 6.0.0"
    }
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    vault = {
      source  = "hashicorp/vault"
      version = "~> 4.0"
    }
  }
}

provider "cloudflare" {
  api_token = "${var.cloudflare_token}"
}

locals {
  r2_access_key_id_effective     = trimspace(var.r2_access_key_id)
  r2_secret_access_key_effective = trimspace(var.r2_secret_access_key) != "" ? trimspace(var.r2_secret_access_key) : sha256(var.cloudflare_token)
}

provider "aws" {
  alias = "r2"

  region     = "us-east-1"
  access_key = local.r2_access_key_id_effective != "" ? local.r2_access_key_id_effective : "unused"
  secret_key = local.r2_secret_access_key_effective != "" ? local.r2_secret_access_key_effective : "unused"

  skip_credentials_validation = true
  skip_metadata_api_check     = true
  skip_region_validation      = true
  skip_requesting_account_id  = true
  s3_use_path_style           = true

  endpoints {
    s3 = "https://${var.cloudflare_account_id}.r2.cloudflarestorage.com"
  }
}
