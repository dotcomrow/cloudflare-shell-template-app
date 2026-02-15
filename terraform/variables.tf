variable org_name {
  description = "Organization name"
  type        = string
  nullable = false
}
variable "domain" {
  description = "domain in cloudflare"
  type        = string
  nullable    = false
}

variable "cloudflare_token" {
  description = "Cloudflare token"
  type        = string
  nullable    = false
}

variable "cloudflare_account_id" {
  description = "Cloudflare account id"
  type        = string
  nullable    = false
}

variable "cloudflare_zone_id" {
  description = "cloudflare worker zone id"
  type        = string
  nullable    = false
}

variable "project_name" {
  description = "project name"
  type        = string
  nullable    = false
}

variable GCP_LOGGING_PROJECT_ID {
  description = "GCP logging project id"
  type        = string
  nullable = false
}

variable GCP_LOGGING_CREDENTIALS {
  description = "GCP logging credentials"
  type        = string
  nullable = false
}

variable "d1_dev_cache_id" {
  description = "Optional explicit D1 UUID for dev CACHE binding. If set, name lookup is skipped."
  type        = string
  default     = ""
  nullable    = false
}

variable "d1_prod_cache_id" {
  description = "Optional explicit D1 UUID for prod CACHE binding. If set, name lookup is skipped."
  type        = string
  default     = ""
  nullable    = false
}

variable "d1_dev_cache_name" {
  description = "D1 database name used for dev CACHE lookup when d1_dev_cache_id is empty"
  type        = string
  default     = "pulse_ui_dev_cache"
  nullable    = false
}

variable "d1_prod_cache_name" {
  description = "D1 database name used for prod CACHE lookup when d1_prod_cache_id is empty"
  type        = string
  default     = "pulse_ui_prod_cache"
  nullable    = false
}
