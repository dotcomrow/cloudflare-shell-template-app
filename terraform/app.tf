resource "cloudflare_pages_domain" "app" {
  account_id   = var.cloudflare_account_id
  project_name = var.project_name
  domain       = "${var.project_name}.${var.domain}"
  depends_on = [cloudflare_pages_project.app]
}

resource "cloudflare_record" "app" {
  zone_id         = var.cloudflare_zone_id
  name            = var.project_name
  content           = cloudflare_pages_project.app.domains[0]
  type            = "CNAME"
  ttl             = 3600
  allow_overwrite = true
}

resource "cloudflare_pages_project" "app" {
  account_id        = var.cloudflare_account_id
  name              = var.project_name
  production_branch = "prod"
  source {
    type = "github"
    config {
      owner                         = var.org_name
      repo_name                     = var.project_name
      production_branch             = "prod"
      pr_comments_enabled           = true
      deployments_enabled           = true
      production_deployment_enabled = true
      preview_deployment_setting    = "all"
      preview_branch_excludes       = [ "prod"]
    }
  }

  build_config {
    build_command       = "npm run deploy"
    destination_dir     = ".vercel/output/static"
    build_caching       = true
  }

  deployment_configs {
    production {
        compatibility_flags = ["nodejs_compat"]
        environment_variables = {
          GCP_LOGGING_PROJECT_ID = var.GCP_LOGGING_PROJECT_ID
          LOG_NAME = "${var.project_name}_prod_app_log"
          ENVIRONMENT = "prod"
          DIRECTUS_GRAPHQL_ENDPOINT = var.directus_graphql_endpoint
          DIRECTUS_CONTENT_COLLECTION = var.directus_content_collection
          DIRECTUS_CONTENT_FIELDS = var.directus_content_fields
          DIRECTUS_CONTENT_SLUG = var.directus_content_slug
          DIRECTUS_CONTENT_SLUG_FIELD = var.directus_content_slug_field
          DIRECTUS_CONTENT_USE_SLUG_FILTER = var.directus_content_use_slug_filter
          DIRECTUS_CACHE_KEY = var.directus_cache_key
          DIRECTUS_CACHE_TTL_SECONDS = var.directus_cache_ttl_seconds
          DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH = var.directus_cache_allow_runtime_refresh
          CACHE_REFRESH_AUTH_JWKS_URL = var.cache_refresh_auth_jwks_url
          CACHE_REFRESH_AUTH_ISSUER = var.cache_refresh_auth_issuer
          CACHE_REFRESH_AUTH_AUDIENCE = local.cache_refresh_auth_audience_effective
          CACHE_REFRESH_AUTH_ALLOWED_CLIENTS = var.cache_refresh_auth_allowed_clients
        }

        secrets = {
          GCP_LOGGING_CREDENTIALS = var.GCP_LOGGING_CREDENTIALS
          DIRECTUS_CLIENT_ID      = var.directus_client_id
          DIRECTUS_CLIENT_SECRET  = var.directus_client_secret
        }

        d1_databases = {
          CACHE = cloudflare_d1_database.cache_production.id
        }

        service_binding {
          name    = "GRAPHQL"
          service = "cf-suncoast-graphql-proxy-prod"
        }

    }

    preview {
      compatibility_flags = ["nodejs_compat"]
      environment_variables = {
          GCP_LOGGING_PROJECT_ID = var.GCP_LOGGING_PROJECT_ID
          LOG_NAME = "${var.project_name}_dev_app_log"
          ENVIRONMENT = "dev"
          DIRECTUS_GRAPHQL_ENDPOINT = var.directus_graphql_endpoint
          DIRECTUS_CONTENT_COLLECTION = var.directus_content_collection
          DIRECTUS_CONTENT_FIELDS = var.directus_content_fields
          DIRECTUS_CONTENT_SLUG = var.directus_content_slug
          DIRECTUS_CONTENT_SLUG_FIELD = var.directus_content_slug_field
          DIRECTUS_CONTENT_USE_SLUG_FILTER = var.directus_content_use_slug_filter
          DIRECTUS_CACHE_KEY = var.directus_cache_key
          DIRECTUS_CACHE_TTL_SECONDS = var.directus_cache_ttl_seconds
          DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH = var.directus_cache_allow_runtime_refresh
          CACHE_REFRESH_AUTH_JWKS_URL = var.cache_refresh_auth_jwks_url
          CACHE_REFRESH_AUTH_ISSUER = var.cache_refresh_auth_issuer
          CACHE_REFRESH_AUTH_AUDIENCE = local.cache_refresh_auth_audience_effective
          CACHE_REFRESH_AUTH_ALLOWED_CLIENTS = var.cache_refresh_auth_allowed_clients
        }

        secrets = {
          GCP_LOGGING_CREDENTIALS = var.GCP_LOGGING_CREDENTIALS
          DIRECTUS_CLIENT_ID      = var.directus_client_id
          DIRECTUS_CLIENT_SECRET  = var.directus_client_secret
        }

        d1_databases = {
          CACHE = cloudflare_d1_database.cache_preview.id
        }

        service_binding {
          name    = "GRAPHQL"
          service = "cf-suncoast-graphql-proxy-dev"
        }

    }
  }
}
