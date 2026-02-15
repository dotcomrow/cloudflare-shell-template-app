# Suncoast Home App Shell

Mobile-first Next.js app shell deployed on Cloudflare Pages and populated from Directus via a GraphQL Cloudflare service binding.

## Runtime Flow

1. The app server component calls the `GRAPHQL` service binding (`https://api/graphql`) when deployed on Cloudflare.
2. The request includes `DIRECTUS_CLIENT_ID` and `DIRECTUS_CLIENT_SECRET` headers.
3. The GraphQL service returns Directus collection content.
4. The shell renders the first row as hero content and remaining rows as section cards.

For local development without service binding, the app falls back to `DIRECTUS_GRAPHQL_ENDPOINT`.

## Terraform Variables

Set these in your Terraform workspace:

- `directus_client_id`
- `directus_client_secret`
- `directus_graphql_endpoint` (optional local/runtime fallback URL)
- `directus_content_collection` (default: `app_shell`)
- `directus_content_fields` (default: `id,title,subtitle,body,cta_label,cta_url,updated_at,sort`)
- `directus_content_slug` (default: `home`)
- `directus_content_slug_field` (default: `slug`)
- `directus_content_use_slug_filter` (default: `true`, set `false` to fetch the collection without slug filter)

These are injected into both preview and production Pages deployments.

## Local Development

```bash
npm install
npm run dev
```

## Cloudflare Build

```bash
npm run deploy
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
