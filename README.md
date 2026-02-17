# Suncoast Home App Shell

Mobile-first Next.js app shell deployed to Cloudflare Workers using OpenNext.

## Runtime Architecture

1. User requests read app-shell content from Cloudflare D1 (`CACHE` binding).
2. Runtime GraphQL calls are made through the `GRAPHQL` service binding.
3. `DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH` controls whether user traffic can refresh from origin.
4. Cache refresh can also run out-of-band through `POST /api/cache/refresh`.

## Required Worker Bindings

- `CACHE` (D1 database)
- `GRAPHQL` (service binding)

`wrangler.jsonc` contains preview/production binding stubs and service names:

- production GraphQL service: `cf-suncoast-graphql-proxy-prod`
- preview GraphQL service: `cf-suncoast-graphql-proxy-dev`

The app now resolves D1 `database_id` values dynamically from `database_name`
at deploy time and writes `.wrangler/wrangler.resolved.jsonc`.

## Terraform Variables For Worker Domains

Terraform now maps custom domains to deployed Worker services using `cloudflare_worker_domain`.

- `worker_service_name_production` (optional; default `<project_name>`)
- `worker_service_name_preview` (optional; default `<project_name>`)
- `worker_preview_hostname` (optional; empty disables preview custom domain)
- `manage_worker_domains` (default `false`; set `true` only if your Worker service/environment model is compatible with `cloudflare_worker_domain`)
- `worker_domain_environment_production` (optional; empty maps root service, set e.g. `production` only if that named env exists)
- `worker_domain_environment_preview` (optional; empty maps root service, set e.g. `preview` only if that named env exists)

## Required Secrets

Set these per environment:

```bash
wrangler secret put DIRECTUS_CLIENT_ID --env production
wrangler secret put DIRECTUS_CLIENT_SECRET --env production
wrangler secret put DIRECTUS_CLIENT_ID --env preview
wrangler secret put DIRECTUS_CLIENT_SECRET --env preview
```

For `/api/cache/refresh` token verification, set:

```bash
wrangler secret put CACHE_REFRESH_AUTH_JWKS_URL --env production
wrangler secret put CACHE_REFRESH_AUTH_ISSUER --env production
wrangler secret put CACHE_REFRESH_AUTH_AUDIENCE --env production
wrangler secret put CACHE_REFRESH_AUTH_ALLOWED_CLIENTS --env production
```

Repeat for `--env preview` if needed.

## Local Development

Run standard Next.js dev:

```bash
npm install
npm run dev
```

Run worker preview of the production build:

```bash
npm run cf:preview
```

## Build And Deploy

Build OpenNext output:

```bash
npm run cf:build
```

Deploy preview worker:

```bash
npm run cf:deploy:preview
```

Deploy production worker:

```bash
npm run cf:deploy:production
```

Both deploy scripts run `npm run cf:resolve-config` first, which executes
`wrangler d1 list --json` and maps each configured `database_name` to its live
UUID. In CI, make sure `CLOUDFLARE_API_TOKEN` is set.

Apply Terraform for D1 + custom domains:

```bash
cd terraform
terraform apply
```

Run at least one `npm run cf:deploy:production` before Terraform applies Worker domain mapping, so the target Worker service exists.

## Cache Refresh Endpoint

```bash
curl -X POST "https://<app-domain>/api/cache/refresh" \
  -H "Authorization: Bearer <access_token>"
```

## Scheduled Refresh Worker (Optional)

Use:

- `workers/cache-refresher/worker.ts`
- `workers/cache-refresher/wrangler.toml.example`

Typical Keycloak config:

- `TOKEN_URL = "https://auth.suncoast.systems/realms/external/protocol/openid-connect/token"`
- `TOKEN_AUDIENCE = "<graphql-api-client-id>"`

Deploy refresher worker:

```bash
wrangler deploy --config workers/cache-refresher/wrangler.toml
```

## Terraform Note

Terraform now provisions:

- D1 cache databases (`CACHE` preview + production)
- Optional Worker custom domain mappings (`cloudflare_worker_domain` when `manage_worker_domains=true`)

Use `wrangler` deployment for Worker code and runtime bindings.

## iOS And Android Wrapping (Capacitor)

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
