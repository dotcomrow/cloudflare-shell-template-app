# Suncoast Home App Shell

Mobile-first Next.js app shell deployed on Cloudflare Pages and populated from Directus GraphQL.

## Cache Architecture

1. User requests hit the app and read content from Cloudflare D1 (`CACHE` binding).
2. The app can hit Directus on user requests when `DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH=true`.
3. Cache refresh happens out-of-band through `POST /api/cache/refresh`.
4. Refresh calls the `GRAPHQL` service binding (fallback: `DIRECTUS_GRAPHQL_ENDPOINT`) with `DIRECTUS_CLIENT_ID` and `DIRECTUS_CLIENT_SECRET`.
5. New payload is written to D1 with TTL metadata.

This keeps user traffic off Directus while still allowing scheduled cache updates.
The preview and production D1 cache databases are created by Terraform.

## Terraform Variables

Set these in your Terraform workspace:

- `directus_client_id`
- `directus_client_secret`
- `directus_graphql_endpoint` (fallback URL for environments where `GRAPHQL` service binding is unavailable, such as local dev)
- `directus_content_collection` (default: `app_shell`)
- `directus_content_fields` (default: `id,title,subtitle,body,cta_label,cta_url,updated_at,sort`)
- `directus_content_slug` (default: `home`)
- `directus_content_slug_field` (default: `slug`)
- `directus_content_use_slug_filter` (default: `true`, set `false` to fetch the collection without slug filter)
- `directus_cache_key` (optional explicit D1 key)
- `directus_cache_ttl_seconds` (default: `900`)
- `directus_cache_allow_runtime_refresh` (default: `true`; set `false` to block live origin pulls from user traffic)
- `cache_refresh_auth_jwks_url` (JWKS URL for refresh endpoint bearer token verification)
- `cache_refresh_auth_issuer` (optional strict issuer check)
- `cache_refresh_auth_audience` (optional explicit comma-separated allowed audiences; if empty, can be resolved from Vault)
- `cache_refresh_auth_audience_lookup_from_vault` (default: `true`)
- `cache_refresh_auth_audience_vault_mount` (default: `secret`)
- `cache_refresh_auth_audience_vault_name` (default: `keycloak-client-id-graphql-api`)
- `cache_refresh_auth_audience_vault_field` (default: `value`)
- `vault_addr` (optional if `VAULT_ADDR` env var is set in Terraform runtime)
- `vault_token` (optional if `VAULT_TOKEN` env var is set in Terraform runtime)
- `vault_namespace` (optional)
- `cache_refresh_auth_allowed_clients` (optional comma-separated allowed OAuth client IDs; default `cms-site-external,cms-site-internal`)
- `d1_dev_cache_name` (D1 database Terraform will create for preview)
- `d1_prod_cache_name` (D1 database Terraform will create for production)

These are injected into both preview and production Pages deployments.

If these D1 databases already exist in your Cloudflare account, import them into Terraform state before `apply`:

```bash
terraform import cloudflare_d1_database.cache_preview "<account_id>/<database_uuid>"
terraform import cloudflare_d1_database.cache_production "<account_id>/<database_uuid>"
```

## Terraform Execution In This Repo

Terraform apply is executed by `.github/workflows/terraform-deploy.yml` and now runs on:

- push to `prod` with changes under `terraform/**`
- manual trigger (`workflow_dispatch`)

If D1 databases are missing in Cloudflare UI, check this workflow run first and confirm the apply succeeded.

## Keycloak Values (auth.suncoast.systems)

From your Keycloak workspace, these clients are in the `external` realm and intended for this flow:

- `cms-site-external`
- `cms-site-internal`

Use:

- `cache_refresh_auth_jwks_url = "https://auth.suncoast.systems/realms/external/protocol/openid-connect/certs"`
- `cache_refresh_auth_issuer = "https://auth.suncoast.systems/realms/external"`
- `cache_refresh_auth_audience = ""` (leave empty to auto-read audience from Vault)
- `cache_refresh_auth_audience_lookup_from_vault = true`
- `cache_refresh_auth_audience_vault_mount = "secret"`
- `cache_refresh_auth_audience_vault_name = "keycloak-client-id-graphql-api"`
- `cache_refresh_auth_audience_vault_field = "value"`
- `cache_refresh_auth_allowed_clients = "cms-site-external,cms-site-internal"` (or the real resolved client IDs if yours are overridden via Vault secrets)

Lookup precedence:

1. `cache_refresh_auth_audience` (if non-empty, Terraform uses this directly)
2. Otherwise, Terraform reads Vault KVv2 at `secret/data/keycloak-client-id-graphql-api` field `value`

To enable the lookup in Terraform Cloud, set either:

- Terraform variables `vault_addr`, `vault_token` (sensitive), optional `vault_namespace`
- or environment variables `VAULT_ADDR`, `VAULT_TOKEN`, optional `VAULT_NAMESPACE`

## Refresh Process Options

### Option 1: Pull on Schedule (Cloudflare Worker Cron)

Use the included worker template:

- `workers/cache-refresher/worker.ts`
- `workers/cache-refresher/wrangler.toml.example`

Example:

1. Copy `workers/cache-refresher/wrangler.toml.example` to `workers/cache-refresher/wrangler.toml`.
2. Set `APP_BASE_URL` to your deployed app URL.
3. Configure auth provider endpoint/claims in `wrangler.toml`:

- `TOKEN_URL`
- `TOKEN_SCOPE`
- optionally `TOKEN_AUDIENCE`

For your Keycloak setup this is typically:

- `TOKEN_URL = "https://auth.suncoast.systems/realms/external/protocol/openid-connect/token"`
- `TOKEN_AUDIENCE = "<graphql-api-client-id>"`

4. Set OAuth client secrets:

```bash
wrangler secret put TOKEN_CLIENT_ID --config workers/cache-refresher/wrangler.toml
wrangler secret put TOKEN_CLIENT_SECRET --config workers/cache-refresher/wrangler.toml
```

5. Deploy:

```bash
wrangler deploy --config workers/cache-refresher/wrangler.toml
```

### Option 2: Push on Publish (Directus Webhook)

Configure Directus to call:

- `POST https://<app-domain>/api/cache/refresh`
- Header: `Authorization: Bearer <access_token_from_your_auth_provider>`

This refreshes D1 immediately after publish events.

## Mobile Native Device Cache

- The app persists last-good CMS payload in `localStorage` on the device.
- If network/server cache is temporarily unavailable, the app falls back to this device copy.
- For installed web/mobile web, service worker assets are also cached by `next-pwa`.
- For Capacitor native wrappers, the same webview storage behavior keeps cached content on device.

## Local Development

```bash
npm install
npm run dev
```

## Cloudflare Build

```bash
npm run deploy
```

## Manual Cache Refresh

```bash
curl -X POST "https://<app-domain>/api/cache/refresh" \
  -H "Authorization: Bearer <access_token>"
```

## iOS and Android Wrapping (Capacitor)

This repository includes `capacitor.config.json` configured as a native wrapper around your deployed web app URL.

1. Update `capacitor.config.json` `server.url` to your deployed domain.
2. Add native platforms:

```bash
npm run mobile:add:ios
npm run mobile:add:android
```

3. Sync and open native projects:

```bash
npm run mobile:sync
npm run mobile:open:ios
npm run mobile:open:android
```
