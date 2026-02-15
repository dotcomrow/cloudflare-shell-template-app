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

variable "directus_client_id" {
  description = "Client id used by the GraphQL service to access Directus content"
  type        = string
  nullable    = false
}

variable "directus_client_secret" {
  description = "Client secret used by the GraphQL service to access Directus content"
  type        = string
  nullable    = false
  sensitive   = true
}

variable "directus_graphql_endpoint" {
  description = "Fallback GraphQL endpoint for local runtime when service binding is unavailable"
  type        = string
  default     = ""
  nullable    = false
}

variable "directus_content_collection" {
  description = "Directus collection name rendered in the app shell"
  type        = string
  default     = "app_shell"
  nullable    = false
}

variable "directus_content_fields" {
  description = "Comma-separated Directus collection fields to request through GraphQL"
  type        = string
  default     = "id,title,subtitle,body,cta_label,cta_url,updated_at,sort"
  nullable    = false
}

variable "directus_content_slug" {
  description = "Slug value used to filter the Directus app shell collection"
  type        = string
  default     = "home"
  nullable    = false
}

variable "directus_content_slug_field" {
  description = "Slug field name used for filtering Directus content"
  type        = string
  default     = "slug"
  nullable    = false
}

variable "directus_content_use_slug_filter" {
  description = "Set to false to disable slug filtering and return collection rows directly"
  type        = string
  default     = "true"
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
