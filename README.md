# Suncoast Home App Shell

Mobile-first Next.js app shell deployed to Cloudflare Workers using OpenNext.

## Runtime Architecture

1. User requests read app-shell content from Cloudflare D1 (`CACHE` binding).
2. Runtime GraphQL calls are made through the `GRAPHQL` service binding.
3. Runtime GraphQL calls use OAuth client-credentials to obtain a bearer token.
4. Cached app-shell content is treated as persistent by user traffic and is replaced by `POST /api/cache/refresh` after Directus edits.
5. `DIRECTUS_CACHE_SEED_ON_MISS` lets an empty cache self-seed from Directus on the first page hit after deploy; `DIRECTUS_CACHE_ALLOW_RUNTIME_REFRESH` is a break-glass origin fallback for existing cache recovery paths.
6. Cache refresh normally runs out-of-band through `POST /api/cache/refresh`.
7. HTML and static asset cache headers are set in `src/middleware.ts`.
8. Browser clients call `GET /api/cache/version` and reload only when `contentHash` changes.
9. Directus media is served from `/assets/<file-id>` by the shell Worker, backed by R2 (`MEDIA`) and fetched through a Hasura GraphQL action over the GraphQL proxy service binding.

### Android Digital Asset Links

Configure `/.well-known/assetlinks.json` in Directus under Content Items
(`cms_content_items`). Create one item per hostname, set its content key to
`android-assetlinks:<hostname>`, and select the shell's site key and release
channel. Set the status to Published and turn off translation for the item.
For example, the preview website uses `android-assetlinks:www-preview.suncoast.systems`,
site key `external`, and release channel `preview`.

Set Content JSON to this shape and replace the sample package and fingerprint
with the values for that Android build.

```json
{
  "apps": [
    {
      "package_name": "test.studio.android",
      "sha256_cert_fingerprints": [
        "AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB"
      ]
    }
  ]
}
```

For Play-distributed builds, copy the public SHA-256 fingerprint from the
**App signing key certificate** in Play Console. Include additional public
signing certificates if the hostname should trust builds signed by those
certificates. The response is generated from the published item for the exact
hostname, site, and channel. An unconfigured hostname returns `[]`. An invalid
item or an upstream failure returns HTTP 503 with no associations.

### Apple Associated Domains

The iOS app uses an HTTPS callback for the system sign-in session. In Directus
Content Items (`cms_content_items`), create a published item with content key
`apple-app-site-association:<hostname>`, the app shell's site key and release
channel, and translation turned off. Set Content JSON to the Apple Team ID and
bundle ID for the exact app and channel. For Internal Preview the key is
`apple-app-site-association:internal-preview.suncoast.systems`, site key
`internal`, channel `preview`.

```json
{
  "apps": ["ABCDE12345.systems.suncoast.internal.preview"]
}
```

The shell serves the validated identifiers as `webcredentials.apps` at
`/.well-known/apple-app-site-association`. A host without a published record
returns HTTP 404. Verify the exact hostname gives HTTP 200 with JSON and no
redirect before testing a signed app. Apple can take time to fetch changes
through its associated domains CDN. See the [iOS release guide](native/store/README.md#ios-setup).

### ShellRuntimeV1 compatibility facade

Every browser-mounted CMS module receives a `contractRuntime` field implementing `ShellRuntimeV1` from `@dotcomrow/shell-contract`. Privileged capabilities and authentication are available only through this facade; raw credentials are not exposed through DOM attributes, browser globals, events, or the legacy mount environment.

The facade currently provides:

- sanitized authentication snapshots and sign-in/sign-out requests
- named-target authorized HTTP and GraphQL calls
- app/site/channel/module/user-scoped transactional storage
- public and authenticated-private Cache Storage with scoped purging, TTL/stale windows, bounded LRU eviction, and tag invalidation
- manifest-allowlisted, shell-owned realtime subscriptions with bounded connections, payloads, and reconnects
- typed events, navigation, device, network, notifications, updates, and telemetry
- stable contract result and error envelopes

Realtime subscriptions are enabled only when a module manifest declares an exact target, transport, and channel allowlist. General module realtime initially uses same-origin server-sent events; connection URLs, lifecycle, limits, and reconnect behavior remain shell-owned, and an undeclared subscription fails closed. Durable operation receipts and browser-subscription reconciliation use shell-owned `graphql-transport-ws` connections to the manifest-declared `platform-graphql` target. The connections default through the same-origin `/graphql` proxy so the Worker can attach the existing HttpOnly browser ownership proof without exposing it to browser JavaScript. Both anonymous and authenticated browser-subscription reconciliation use the dedicated shared socket after initial registration; an unavailable socket retains the same-origin HTTP fallback. Durable synchronization uses an IndexedDB queue scoped by app, site, release channel, module, and authenticated subject. Modules may queue only operation types declared by their published manifest; credentials are reacquired at execution time and never persisted. Read and idempotent operations can replay through service-worker, startup, and connectivity triggers, while destructive administrative mutations remain foreground-only and require confirmation. Public cache entries are scoped by app, site, release channel, locale, and module; private entries add tenant/user/session scope and are purged on identity change. Sensitive data remains network-only.

Shell updates use a single waiting service worker rather than activating in the middle of an administrative workflow. The update service observes installation, coordinates state across tabs, supports session or explicit-time deferral, blocks activation while an MFE reports dirty work, waits for the new controller, and then reloads only the tab that requested activation. Update discovery runs at startup and is throttled when the installed app returns online or to the foreground. The first deployment from the legacy auto-activation worker self-activates once and records a Cache Storage marker; later workers wait for the managed activation path.

The storage backend uses IndexedDB transactions, applies optimistic record versions and TTLs, and scopes records by app, site, release channel, module instance, and authenticated subject. It imports the prior `localStorage` contract namespace once per scope without using it as a runtime fallback, and purges private IndexedDB and legacy records from the prior user scope on logout or user change. `sensitive` records remain network-only and are rejected rather than persisted.

Remote MFEs receive a child runtime whose module identity matches the registry module, rather than the generic remote-loader module. The loader requires a valid module manifest and contract-native `ModuleDefinitionV1`; legacy registry exports and mount adapters are rejected.

The generic remote loader also supplies the resolved registry origin as the child runtime's `module-registry` HTTP target. Remote modules can therefore call the registry through `runtime.services.http` without receiving or attaching bearer tokens themselves.

Application manifests may declare named, same-origin HTTP target bindings in the generic `http.configuration.targetBindings` contract. The shell grants only names also listed in `http.configuration.targets`, rejects absolute and protocol-relative URLs, prevents overrides of shell-owned core targets, strips module-supplied authorization headers, and applies the declared shell credential strategy. Application names, routes, and service behavior remain in the application manifest rather than the shell.

The `platform-graphql` target is credentialed entirely by the shell. Before a contract GraphQL request, the shell refreshes the login session, reuses a current Hasura-capable token when available, or exchanges the login token through the configured auth gateway for a short-lived token containing Hasura claims. Exchanged credentials remain inside the shell runtime and are never returned to the MFE. Exchange configuration failures are reported as an unavailable capability before the GraphQL request begins; authentication, authorization, exchange-service, and GraphQL failures are not replayed.

The v1 auth service exposes token-free identity snapshots assembled from realm, resource, Suncoast, Hasura, and profile claims. Authorization matching is case-insensitive and supports direct actions, resource-qualified permissions, and explicit `role:<name>` or `permission:<name>` requests; backend authorization remains mandatory.

The contract package is built before local development, root type-checking, Next production builds, and Cloudflare builds so the shell consumes the same built ESM entrypoint that is published to GitHub Packages.

Homepage origin query uses GraphQL read-items mutations generated from:

- `DIRECTUS_CONTENT_COLLECTION` (default `cms_pages`)
- `DIRECTUS_LAYOUT_COLLECTION` (default `cms_layout_templates`)

The shell fetches the page row, resolves `layout_template_key`, fetches the template HTML/CSS,
renders slot placeholders (`{{ slot:main }}`, etc.), and serves CMS HTML directly.

### Dynamic CMS page routes

CMS page slugs may use a final named parameter. For an update article page, set
the published `cms_pages.slug` value to `updates/:slug`. A request such as
`/updates/my-first-post` first checks for a literal `updates/my-first-post` CMS
page and then falls back to `updates/:slug`. This keeps explicitly configured
pages higher priority than the dynamic route.

The matched request keeps its real path and exposes the parameter during
request-time rendering:

```handlebars
{{@root.page.path}}
{{@root.page.params.slug}}
```

For the example request these values are `/updates/my-first-post` and
`my-first-post`. Server-rendered section envelope requests also include
`context.params`, and Handlebars processing of their responses exposes the same
value under `@root.page.params.slug`. Server-rendered section `query` and `body`
values are resolved recursively, so a backend request can be configured with:

```json
{
  "query": {
    "slug": "{{@root.page.params.slug}}"
  }
}
```

Refresh the dynamic page cache using the pattern slug (`updates/:slug`), not a
particular article URL.

### Server-rendered page sections

Use the `server-rendered-section` CMS module when one section of a page must be
rendered by a backend at request time. The shell resolves these placeholders on
the server before applying CSP nonces and returning the page; they are not
hydrated as browser modules.

Backend destinations are stored in the Directus `cms_modules` registry rather
than shell deployment variables. On the published `server-rendered-section`
module, configure `default_props.sources` as an object whose keys are source
names that page sections may select:

```json
{
  "account-summary": {
    "url": "https://renderer.internal/sections/",
    "method": "POST",
    "headers": { "authorization": "Bearer deployment-managed-token" },
    "timeoutMs": 5000,
    "maxResponseBytes": 1048576,
    "responseFormat": "html",
    "templateProcessing": "handlebars"
  },
  "news": {
    "url": "https://renderer.internal/",
    "method": "GET",
    "responseFormat": "json",
    "htmlPath": "result.template",
    "templateDataPath": "result.data",
    "templateProcessing": "handlebars"
  }
}
```

The source registry is loaded when the page cache is refreshed, so endpoint and
transport changes require a page refresh but no shell rebuild or deployment.
Restrict write permission on the module registry to platform administrators,
because its URL and headers define server-side outbound calls. Each page section
uses `module_key: server-rendered-section` and supports these props:

```json
{
  "source": "account-summary",
  "query": { "view": "summary" },
  "body": { "display": "compact" },
  "templateData": { "heading": "Account summary" },
  "fallbackHtml": "<p>Account information is temporarily unavailable.</p>",
  "onError": "fallback"
}
```

- `source` is required and must match the Directus module registry.
- `query` accepts string, number, and boolean values.
- A source with `bodyMode: raw` sends the section `body` directly. A source with
  `bodyMode: envelope` sends `{ input, context }`; `context` contains the page
  `slug` and `languageCode`.
- `responseFormat: html` treats the response body as the template.
  `responseFormat: json` selects it with `htmlPath` (default `html`) and selects
  its data with `templateDataPath` (default `data`, with the full JSON response
  as fallback).
- `templateProcessing` defaults to `handlebars`. The supported constrained
  syntax includes variables, `#if`, `#unless`, `#each`, `#with`, `lookup`, and
  the `eq`, `ne`/`neq`, `and`, `or`, `not`, `gt`, `gte`, `lt`, `lte`, and
  `includes` condition helpers. Dates can be rendered with the inline
  `formatDate` helper, for example
  `{{formatDate published_at "MMMM D, YYYY"}}`. Arrays can be copied and sorted
  ascending by a field with a subexpression such as
  `{{#each (sort sections "sort")}}...{{/each}}`. `#if`, `#with`, and `#each`
  accept supported helper subexpressions, including nested `eq`, `and`, `or`,
  and `sort` expressions.
  Response data is the `content` scope, section `templateData` is the `props`
  scope, and page information is available under `cms.page`.
- Common Handlebars context values are supported: `this`, `this.field`, `../`
  parent traversal, `@root`, `@index`, `@key`, `@first`, and `@last`. The root
  context exposes `content`, `props`, `system`, `cms`, `page`, and `request`.
  For example, `{{@root.page.query.category}}` reads the current request's
  `category` query parameter. Repeated query parameters are exposed as arrays.
  The guaranteed page values include `{{@root.page.path}}`,
  `{{@root.page.url}}`, `{{@root.page.query.category}}`, and
  `{{@root.page.query.q}}`.
- Directus content templates that reference `@root.page` or `@root.request` are
  stored in the D1 page cache as deferred template placeholders and evaluated
  for each page request. After adding request-context expressions to an existing
  template, run a purge-and-refresh so the old pre-rendered HTML is replaced by
  the deferred form.
- `onError` defaults to `fallback`; set it to `fail-page` when a backend failure
  should fail the whole page request.
- If the incoming page request contains a valid `Authorization: Bearer ...`
  header, the shell forwards that exact header to every server-render source.
  The browser auth runtime also mirrors its active access token into a secure,
  bounded HttpOnly, same-origin SSR cookie chunks so subsequent document requests
  can use it server-side. Logout clears those cookies. Without either token source, the shell
  removes/omits `Authorization`.
- Authenticated page responses are always `no-store` and vary on
  `Authorization`; the token is never included in template context or POST
  envelopes.
- Backend HTML is trusted server output. Only configure renderers that are
  authorized to supply page markup.

### Request-time CMS template functions

An approved `cms_template_functions` record can populate `system.*` at page-request
time. The shell stores only a deferred, token-agnostic descriptor and invokes the
private `SSR_FUNCTIONS` service binding while rendering the request. Handler
implementations and their outbound allowlists live in the independently deployed
`cloudflare-ssr-functions` repository, so adding a handler does not require a shell
release. Directus never supplies an arbitrary URL or credential.

Configure the Directus record as follows:

- `status`: `published`
- `review_status`: `approved`
- `function_kind`: `outbound`
- `token_key`: for example, `system.updates`
- `function_config`:

```json
{
  "outbound": {
    "service": "cms_updates",
    "authentication": "service",
    "query": {
      "category": "{{@root.page.query.category}}",
      "q": "{{@root.page.query.q}}",
      "limit": 5,
      "offset": 0
    }
  }
}
```

Only `service`, `authentication`, and `query` are accepted under `outbound`.
`authentication` supports `service` (the default) and `user-or-service`.
`service` always uses the shell's client-credentials token. `user-or-service`
uses the current SSR user bearer token when present and otherwise falls back to
the shell client-credentials token. Token values are never stored in Directus.
This authentication policy is enforced by the shared runtime for every registered
outbound handler. Future services use the same per-record setting and
credential-selection contract without adding shell code.
Only `category`, `q`, `limit`, and `offset` are accepted under `query`. The SSR
result is capped at five items per request; configured limits from 1 through 100
remain accepted for compatibility but values above five are reduced to five.
`offset` must be an integer from 0 through 100000. Missing or empty `category`
and `q` values are omitted. Exact request-context expressions preserve repeated
query-string values as arrays.

The cached page contains only a deferred descriptor. The shared runtime performs
the `GRAPHQL` request and request-dependent substitutions while the shell serves
the page. In the default `service` mode, `cms_updates` uses the runtime's
server-to-server GraphQL client-credentials flow and token cache, so
anonymous and authenticated page requests receive the same public result. The
optional `user-or-service` mode supports user-specific results while retaining
anonymous access through the service-credential fallback. Neither token is
added to Directus data, function configuration, template context, generated
HTML, POST variables, or logs.

The action result is assigned directly to the configured token:

```handlebars
{{#each system.updates.items}}
  <article>
    <h2><a href="{{href}}">{{title}}</a></h2>
    <p>{{summary}}</p>
  </article>
{{/each}}

<p>Total: {{system.updates.pagination.total}}</p>
<p>Showing: {{system.updates.pagination.count}}</p>
```

`pagination.total` is the total number of matching update records before the
five-item page limit is applied. `pagination.count` is the number of items in
the current response; `pagination.limit` is `5`, and `pagination.offset` is the
requested page offset.

Pagination templates can use the approved numeric helpers `gt`, `gte`, `add`,
`divide`, and `ceil`, including nested subexpressions:

```handlebars
{{#if (gt system.updates.pagination.total system.updates.pagination.limit)}}
  <p>Page count: {{ceil (divide system.updates.pagination.total system.updates.pagination.limit)}}</p>
{{/if}}

{{#if (gte (add system.updates.pagination.offset system.updates.pagination.count) system.updates.pagination.total)}}
  <span>Last page</span>
{{/if}}
```

Failures are logged with only the token key, fixed service name, sanitized error
code, and optional HTTP status. Rendering continues with an empty `items` array
and zero-total pagination. The outbound request has a five-second timeout, a
one-MiB response limit, rejects redirects, and accepts JSON responses only.

The shell emits sanitized `template_function_runtime_start`,
`template_function_runtime_success`, and `template_function_runtime_failed`
events. The runtime emits handler-level success/failure telemetry. Query values,
bearer tokens, credentials, response bodies, and rendered HTML are never logged.

### Anonymous public CMS functions

Browser code can call approved public CMS functions through the same-origin
backend-for-frontend route without receiving a GraphQL credential:

```text
GET /api/cms/functions/{functionName}
```

The initial allowlisted function is `cms_updates`:

```js
const query = new URLSearchParams({
  category: "company",
  q: "",
  limit: "20",
  offset: "0",
});
const response = await fetch(`/api/cms/functions/cms_updates?${query}`, {
  headers: { accept: "application/json" },
  cache: "no-store",
});
const updates = await response.json();
```

Every successful response includes pagination for the filtered result set:

```json
{
  "ok": true,
  "items": [],
  "pagination": {
    "count": 0,
    "total": 0,
    "limit": 20,
    "offset": 0
  }
}
```

`total` is the total number of records matching the supplied category/search,
before `limit` and `offset` are applied. `count` is the number of records in the
current response. A client can calculate the number of pages as
`Math.ceil(pagination.total / pagination.limit)` and request the next page by
increasing `offset` by `limit`.

The route uses the shell's server-side service credential and returns
`Cache-Control: no-store`. It accepts only `category`, `q`, `limit`, and
`offset`. Unlike the five-item SSR function, this public API accepts limits from
1 through 100. Unknown functions and query fields are rejected.

The registry in `src/lib/cms/public-cms-functions.ts` is the security boundary
for future anonymous functions. Each new function must provide a fixed
server-owned GraphQL action, strict query parser, bounded upstream request, and
response parser. The public request must never choose an action name, URL,
headers, credentials, or arbitrary GraphQL document.

## Server-side browser log ingress

- Browser logger calls in the shell send structured payloads to `POST /api/log/events`.
- `src/app/api/log/events/handler.ts` validates payload shape and size, then forwards accepted browser logs and RUM events to the server-side OpenObserve proxy.
- RUM events are sent by the browser to `APP_LOG_OPENOBSERVE_RUM_ENDPOINT` (default `/api/log/events/v1/rum`) and forwarded to `APP_LOG_OPENOBSERVE_PROXY_URL`.

## Browser Cache Versioning

- Anonymous HTML responses make browsers revalidate and advertise 60 seconds of shared-cache freshness, with a seven-day `stale-while-revalidate` and `stale-if-error` window. The browser and CDN policies are declared by `app_html_cache_control` and `app_html_cdn_cache_control`. Use `max-age` in the CDN-specific header because Cloudflare treats `s-maxage` as requiring synchronous revalidation.
- Requests with authorization, shell access-token cookies, or browser-subscription ownership proof always use `Cache-Control: no-store, no-cache, must-revalidate`. The subscription box refreshes its customer-specific state in the browser. Its same-origin HTTP fallback is network-only in the service worker.
- Published Directus page rows can override the anonymous HTML policy with `page_cache_enabled`, `page_cache_browser_max_age_seconds`, `page_cache_cdn_max_age_seconds`, and `page_cache_stale_while_revalidate_seconds`. Middleware reads these from the D1 content cache, so a page must be refreshed into D1 before the headers change.
- Terraform enables the named `PublicHtml` Workers Cache entrypoint for the external `www-preview.suncoast.systems` workspace. The default entrypoint always runs and sends only cookie-free, uncredentialed HTML GETs for `/status`, `/updates`, and published article routes to the cache. Filtered URLs, Markdown, framework requests, and customer-specific routes go directly to the shell.
- The gateway checks the current CMS cache policy and keys entries by the canonical language and CMS content revision. The cached entrypoint stores only successful, complete HTML. Cloudflare refreshes a stale entry in the background on the next eligible request. A new Worker version starts with its own cache.
- `/manifest.json` is generated from Directus page head asset fields, including icons and optional wide/narrow screenshots.
- Next build assets under `/_next/static/*` use `Cache-Control: public, max-age=31536000, immutable`.
- Service worker assets under `/sw.js` and `/worker-*.js` use `Cache-Control: public, max-age=0, must-revalidate` (override with `app_service_worker_cache_control`).
- Worker-handled static routes default to `Cache-Control: public, max-age=31536000, immutable` (override with `app_static_cache_control`).
- API routes default to `Cache-Control: no-store, no-cache, must-revalidate`.
- The page includes a content hash (`data-content-hash`) and checks `/api/cache/version`.
- If the hash changes after a Directus refresh/deploy, the client reloads with `?cmsv=<hash>`.
- If the hash is unchanged, the browser keeps using cached content.

## Shell Release Metadata

Every production and preview platform deployment creates
`public/release-metadata.json` before compiling the shell. This public record is
limited to the application, build version, timestamp, environment, aggregate
summary, and categorized user-facing changes. Repository commits, authors,
comparison links, and change statistics remain in the private release record.
The first release in a channel establishes the baseline without attempting to
retroactively summarize the repository's earlier history; subsequent releases
include every commit after that baseline without truncating the range.

The release hook asks GitHub Copilot CLI for the user-facing summaries. AI output
must be valid JSON and cover every commit or the generator falls back to
deterministic summaries derived from the commit subjects. This fallback keeps a
release build independent of Copilot availability and records the result as
`summarySource: commit` instead of `summarySource: ai`.

After Terraform applies a shell build, the platform deployment executor
dispatches only `publish-shell-release.yml` for that exact application, commit,
build timestamp, and deployment channel. The workflow verifies that the commit
belongs to `prod`, publishes or updates the private GitHub release tagged
`shell-build-<version>`, attaches the complete private metadata record, and uses
its generated Markdown as the release notes. Production and preview releases
maintain separate comparison baselines.

The shell serves the latest record at `/release-metadata.json` with `no-store`.
It is deliberately excluded from service-worker precaching so a waiting worker
can report its own target version and release-notes URL. The update toast shows
the current and available versions and exposes a **What's new** view with the
build summary and per-commit changes. Cloudflare routes this one static asset
through the Worker first so middleware can enforce the `no-store` response.

GitHub Copilot CLI access must be enabled for Actions in the organization or
repository policy. The workflow's token supplies the required Copilot request
permission. The executor's dedicated GitHub App needs repository Contents read
and Actions write access; it does not need Contents write or Workflows write.
The legacy Terraform deployment workflows remain manually disabled. A published
GitHub release proves the shell build and metadata were created; Terraform Cloud
apply and runtime verification remain separate rollout evidence.

## Browser Push Notifications

The shell includes an `@ducanh2912/next-pwa` custom worker at [`worker/index.js`](worker/index.js).
During a normal shell build, the PWA plugin imports that worker into the generated
`/sw.js` so platform notification events can display browser push notifications
and focus an existing app window when the user clicks them. The same worker
handles shell synchronization tags. It can replay declared, non-destructive,
same-origin shell HTTP operations directly and wakes open clients for named-target
HTTP or GraphQL work that must reacquire the active shell credential.

Browser-subscription reconciliation uses a dedicated, page-shared GraphQL
WebSocket transport for anonymous and authenticated shell sessions. It runs at
startup, when the app returns online or to the foreground, when the service
worker observes `pushsubscriptionchange`, and on a 15-minute safety interval.
Initial registration and a failed socket retain the ownership-protected
same-origin HTTP fallback.

The shell maintains at most two shared `platform-graphql` WebSocket lanes per
endpoint: one for browser-subscription reconciliation and one general lane that
multiplexes every MFE/runtime query and subscription. Keeping the browser lane
separate prevents proof-cookie context refreshes from interrupting application
queries, while pooling the general lane prevents per-module socket fan-out.

Same-origin `GET /graphql` WebSocket upgrades are handled by the outer
Cloudflare Worker entry before OpenNext. The entry forwards the upgrade through
the `GRAPHQL` service binding and bridges the returned WebSocket handle while
preserving its `101 Switching Protocols` response. Hasura does not forward
`connection_init` headers to action webhooks, so the bridge injects the secret
from the HttpOnly ownership cookie directly into only the exact allowlisted
resolve, reconcile, and upsert mutation payloads after matching both the
subscription and browser-installation identifiers. Client-supplied proof headers
and secrets are stripped from those operations. The browser ID is forwarded as
an internal upgrade header without forwarding browser cookies. Ordinary GraphQL
HTTP requests continue through the Next route.

The browser-subscription lane is marked separately from the general MFE lane.
The Worker accepts it only from the same origin with a valid HttpOnly ownership
proof, replaces browser-supplied connection credentials with its short-lived
service token, and rejects binary frames plus every GraphQL document outside the
three exact browser-subscription operations. Each operation must match the
subscription and installation identifiers in the proof before it is forwarded.

The Cloudflare build runs `cf:patch-service-worker` after OpenNext finishes. That
patch copies the final `public/sw.js`, `public/workbox-*.js`, and
`public/worker-*.js` assets into `.open-next/assets`, removes stale custom-worker
bundles from the OpenNext output, and fails the build if a served worker contains
a CommonJS `require()` call.

Browser subscription registration is intentionally anonymous-capable. The browser
calls same-origin shell API routes, and the shell Worker uses its server-side
Directus/GraphQL service identity to invoke these Hasura actions:

- `gravitee_platform_notification_api_getbrowserpushpublickey`
- `gravitee_platform_notification_api_upsertbrowsersubscription`

The internal and external shell service clients must both be allowed to exchange
tokens to the `graphql-api` audience, and the resulting token must have Hasura
role `user`, because these actions are permissioned for that role.

MFEs test browser notification support through the shell contract without prompting the user:

```js
const result = await runtime.services.notifications.getContext();
if (!result.ok || !result.value.available) {
  // Use the product's declared non-push delivery policy.
}
```

The notification runtime and service-worker registration are shell-private; no
notification browser global or compatibility event is exposed to MFEs. Browser
push delivery is not fully internal: the platform stores subscriptions and signs
sends with VAPID, but delivery goes through the browser vendor push endpoint in
each subscription.

## Deployment Model

Deployments are Terraform-first:

1. GitHub Action builds OpenNext output (`.open-next/*`). The Wrangler entry at
   `cloudflare-worker/worker.js` wraps the generated OpenNext Worker so raw
   GraphQL WebSocket upgrades can bypass the Next request/response adapter.
   - Build runs a post-step patch (`scripts/patch-prefetch-hints-loader.mjs`) so generated Workers accept new Next.js 16.2 manifest lookups (for example `prefetch-hints` and `subresource-integrity`).
2. GitHub Action runs `wrangler deploy --dry-run` to produce a bundled `worker.js`.
3. Worker bundle + assets are copied into `terraform/.open-next`.
4. Terraform Cloud applies (workspace execution mode is enforced to `agent`):
   - `cloudflare_worker` (ensures the Worker service exists)
   - `cloudflare_worker_version` (Worker code + bindings + assets)
   - `cloudflare_workers_deployment` (ships latest version to 100%)
   - D1 database resources (`cloudflare_d1_database`)
   - optional `cloudflare_workers_custom_domain` mappings

Wrangler commands are still available for local preview/testing.

Branch/source model:

- `prod` is the only shell app code branch used for both production and preview deployments.
- production -> workspace `<repo-name>` -> `deployment_environment=production`
- preview -> workspace `<repo-name>-preview` -> `deployment_environment=preview`
- production sets `manage_d1_resources=true`; preview sets `manage_d1_resources=false`
- production sets `manage_r2_resources=true` (R2 owner); preview sets `manage_r2_resources=false` to keep first-run bucket creation and ongoing ownership consistent
- preview and production serve different content through environment/workspace variables, not through different shell app code branches
- workflow workspace names are derived from the repository name
- if the target workspace does not exist, deploy workflow fails (workspace creation belongs to `initial-deploy.yml`)

## Required GitHub Variables

Set this at repository or organization scope:

- `TFE_AGENT_POOL_ID` (required; Terraform Deploy and Initial Deploy enforce workspace `execution-mode=agent` and this pool id)
- `KEYCLOAK_REALM` (required; must be `internal` or `external`; workflows fail fast if missing/invalid and propagate this into Terraform `keycloak_realm`)
- `DIRECTUS_CONTENT_APP_ID` (required; non-secret logical `cms_apps.id` UUID used to select pages owned by this application across internal/external deployments)
- `DIRECTUS_CONTENT_SITE_KEY` (optional; internal/external site boundary used with the app id to select Directus content. Defaults to `KEYCLOAK_REALM` for backwards compatibility.)
- `KEYCLOAK_AUTH_HOST` (optional; defaults to `auth-origin.suncoast.systems`; used by deploy workflows when seeding `directus_auth_token_url`, `cache_refresh_auth_issuer`, and `cache_refresh_auth_jwks_url`)
- `APP_AUTH_GATEWAY_URL` (optional; defaults to `https://login.suncoast.systems`; browser login gateway URL injected into the Worker)
- `APP_AUTH_GATEWAY_ADMIN_URL` (optional; defaults to `https://login.suncoast.systems`; passed to Terraform so the Terraform agent can register/update `/v1/apps`)
- `APP_BASE_DOMAIN` (optional; defaults to `suncoast.systems`; used to derive auth-gateway app base URLs)
- `APP_AUTH_BASE_URL_PRODUCTION` (optional; explicit production app URL for auth-gateway allowlist; default `https://<repo-name>.<APP_BASE_DOMAIN>`)
- `APP_AUTH_BASE_URL_PREVIEW` (optional; explicit preview app URL for auth-gateway allowlist; default `https://<repo-name>-preview.<APP_BASE_DOMAIN>`)

Required GitHub secrets or variables:

- `AUTH_GATEWAY_ADMIN_TOKEN` (required; workflows pass this to Terraform as `TF_VAR_app_auth_gateway_admin_token` for authenticated `/v1/apps` writes)

If workspace execution mode still shows `remote`, check HCP Terraform project defaults/policies:
workspace-level overrides for execution mode and agent pool must be allowed (or project defaults must already point to the same agent pool).

## Terraform Variables For Worker Domains

Terraform now maps custom domains to deployed Worker services using `cloudflare_workers_custom_domain`.
Terraform also maps URL routes to Worker services using `cloudflare_workers_route`.

- `worker_service_name_production` (optional; default `<project_name>`)
- `worker_service_name_preview` (optional; default `<project_name>-preview`)
- `worker_preview_hostname` (optional; default `<project_name>-preview.<domain>`)
- `manage_worker_domains` (default `true`; set `false` to skip custom domain attachment)
- `manage_worker_routes` (default `true`; set `false` to skip route management)
- `worker_production_route_pattern` (optional; default `<project_name>.<domain>/*`)
- `worker_preview_route_pattern` (optional; default `<worker_preview_hostname>/*`)
- legacy `worker_domain_environment_production` / `worker_domain_environment_preview` are still used as route pattern fallbacks when the new route variables are empty
- `enable_workers_dev_subdomain` / `enable_workers_dev_previews` (default `true`; controls workers.dev visibility and preview links)
- `enable_worker_observability` (default `true`)
- `enable_worker_observability_logs` (default `true`)
- `enable_worker_observability_invocation_logs` (default `true`)
- `worker_observability_head_sampling_rate` / `worker_observability_logs_head_sampling_rate` (default `1.0`)

## Required Terraform Variables

Set these in Terraform Cloud workspace variables (sensitive where applicable):

- `cloudflare_token`
- `cloudflare_account_id`
- `cloudflare_zone_id`
- `keycloak_realm` (required; canonical realm selector for auth and bearer defaults; must be `internal` or `external`)
- `directus_client_lookup_from_vault` (default `true`; when enabled, Vault values are always used for worker Directus auth)
- `directus_client_id` (only used when `directus_client_lookup_from_vault=false`)
- `directus_client_secret` (only used when `directus_client_lookup_from_vault=false`)
- `directus_client_id_vault_name_template` (default `keycloak-client-id-cms-site-{site_key}`)
- `directus_client_secret_vault_name_template` (default `keycloak-client-secret-cms-site-{site_key}`)
- `directus_auth_token_url` (optional override; leave empty to use `https://<keycloak_auth_dns_name>.<domain><keycloak_auth_token_path>`)
- `keycloak_auth_token_path` (optional override; defaults to `/realms/<keycloak_realm>/protocol/openid-connect/token`)
- `keycloak_auth_jwks_path` (optional override; defaults to `/realms/<keycloak_realm>/protocol/openid-connect/certs`)
- `directus_content_app_id` (required non-secret logical `cms_apps.id` UUID used to filter `cms_pages.app_id`)
- `directus_content_site_key` (optional internal/external boundary used to filter rows by `site_key`; defaults to `<keycloak_realm>` for backwards compatibility)
- when Vault lookup is enabled, default Directus client secret names use `{site_key}`; create per-app Vault entries or override `directus_client_id_vault_name_template` / `directus_client_secret_vault_name_template` if credentials are realm-scoped
- `cache_refresh_auth_allowed_clients` (optional override; defaults to `cms-site-<keycloak_realm>`)
- `manage_keycloak_auth_dns_record` (set `true` in the shared-owner workspace to manage auth DNS through tunnel)
- `manage_keycloak_tunnel_config` (set `true` in the shared-owner workspace to manage tunnel ingress)
- `keycloak_tunnel_shared_owner_environment` (default `preview`; only this environment manages shared auth DNS+tunnel config)
- `keycloak_auth_dns_name` (default `auth`)
- `keycloak_tunnel_id` (required when `manage_keycloak_auth_dns_record=true`)
- `keycloak_tunnel_service` (required when `manage_keycloak_tunnel_config=true`, must be `http://` or `https://`)
- `directus_auth_scope` (optional)
- `directus_token_request_max_attempts` (default `2`)
- `directus_token_request_retry_base_ms` (default `250`)
- `directus_token_request_timeout_ms` (default `6000`)
- `cache_refresh_auth_audience_lookup_from_vault` (default `true`; when enabled, Vault value is used for refresh + Directus token audience)
- `directus_auth_audience` (only used when `cache_refresh_auth_audience_lookup_from_vault=false`)
- `cache_refresh_auth_audience_vault_name` (default `keycloak-client-id-graphql-api`)
- `vault_addr` / `vault_token` / `vault_namespace` (required when Vault lookups are enabled)
- `directus_allow_client_header_auth_fallback` (default `false`; set true only if you want non-bearer fallback)
- `app_auth_enabled` (optional; defaults to true when gateway or OIDC browser auth config is present)
- `app_auth_gateway_url` (optional; default `https://login.suncoast.systems`)
- `app_graphql_ws_same_origin_proxy` (default `true`; routes the shared GraphQL WebSocket through this shell's `/graphql` proxy so server-owned browser-subscription proof can be attached without exposing it to JavaScript)
- `app_graphql_ws_url` (optional direct `graphql-transport-ws` endpoint used only when `app_graphql_ws_same_origin_proxy=false`; otherwise the request host's `/graphql` route is used)
- `app_auth_gateway_admin_url` (optional; default `https://login.suncoast.systems`; used by Terraform agent for auth-gateway app registration)
- `app_auth_gateway_admin_token` (sensitive; required when `manage_auth_gateway_app_registrations=true`; bearer token used by Terraform agent for auth-gateway app registration)
- `manage_auth_gateway_app_registrations` (default `true`; when enabled, Terraform agent keeps auth-gateway app slugs/base URLs up to date via `/v1/apps`)
- `app_auth_gateway_request_timeout_seconds` (default `30`; timeout for Terraform agent auth-gateway API requests)
- `app_auth_base_url_production` (optional; default `https://<project_name>.<domain>` for auth-gateway registration)
- `app_auth_base_url_preview` (optional; default `https://<project_name>-preview.<domain>` for auth-gateway registration)
- `app_auth_app_slug_production` (optional; default slugified `project_name`; must exist in auth-gateway allowed apps)
- `app_auth_app_slug_preview` (optional; default `<slugified project_name>-preview`; must exist in auth-gateway allowed apps)
- `app_auth_code_param` (optional; default `gateway_code`)
- `app_auth_start_path` (optional; default `/start`)
- `app_auth_exchange_path` (optional; default `/v1/auth/exchange`)
- `app_auth_client_id` (optional override; in gateway mode defaults to `auth-gateway-public`, otherwise falls back to `DIRECTUS_CLIENT_ID`)
- `app_auth_authorization_url` (optional; defaults from token URL by replacing `/token` with `/auth`)
- `app_auth_token_url` (optional; defaults to `DIRECTUS_AUTH_TOKEN_URL`)
- `app_auth_userinfo_url` (optional; defaults from token URL by replacing `/token` with `/userinfo`)
- `app_auth_logout_url` (optional; defaults from token URL by replacing `/token` with `/logout`)
- `app_auth_scope` (optional; default `openid profile email`)
- `app_auth_audience` (optional)
- `app_auth_account_referrer` (optional fallback/override for Keycloak account `referrer`; default `auth-gateway-public`)
- `app_auth_account_referrer_uri_external` (optional fallback/override for Keycloak account `referrer_uri`; popup defaults to current full page URL)
- `app_auth_account_referrer_uri_internal` (optional fallback/override for Keycloak account `referrer_uri`; popup defaults to current full page URL)
- `app_auth_redirect_uri` (optional; defaults to `<origin>/auth/callback`)
- `app_auth_post_logout_redirect_uri` (optional; defaults to `<origin>`)
- `directus_layout_collection` (default `cms_layout_templates`)
- `directus_layout_fields` (default `id,template_key,status,site_key,html,css`)
- `directus_page_layout_field` (default `layout_template_key`)
- `directus_layout_template_key_field` (default `template_key`)
- `directus_layout_html_field` (default `html`)
- `directus_layout_css_field` (default `css`)
- `directus_page_theme_field` (default `theme_package_key`)
- `directus_page_theme_mode_field` (default `theme_mode`)
- `directus_page_theme_switcher_position_field` (default `theme_switcher_position`)
- `directus_page_theme_switcher_dock_direction_field` (default `theme_switcher_dock_direction`)
- `directus_page_ga_measurement_id_field` (default `analytics_google_measurement_id`)
- `directus_page_openobserve_rum_script_url_field` (default `analytics_openobserve_rum_script_url`)
- `directus_page_openobserve_rum_config_field` (default `analytics_openobserve_rum_config`)
- `app_monitoring_script_src` (optional URL)
- `app_monitoring_script_inline` (optional inline JS)
- `app_channel_talk` (optional object with `plugin_key` and `workers_dev_subdomain`; see [Website support chat](#website-support-chat))
- `app_log_openobserve_proxy_url` (required for telemetry forwarding)
- `app_log_openobserve_proxy_hmac_secret` (required to authenticate telemetry requests at the proxy layer; never send this to clients)
- `app_log_openobserve_rum_endpoint` (optional; same-origin RUM proxy endpoint, default `/api/log/events/v1/rum`)
- `app_log_openobserve_logs_endpoint` (optional; same-origin browser Logs SDK proxy endpoint, default `/api/log/events/v1/logs`)
- `app_log_openobserve_rum_script_url` (optional; default `/openobserve/openobserve-rum.js`; hosted RUM SDK script URL used by pages that opt in)
- `app_log_openobserve_global_enabled` (optional; default `false`; set `true` only to enable deployment-wide RUM on pages without CMS OpenObserve fields)
- `app_log_openobserve_max_request_bytes` (optional; default `4194304`; max raw OpenObserve SDK upload size for RUM/replay/profile payloads)
- `app_log_openobserve_client_token` (required by browser RUM SDK for automatic event capture)
- `app_log_openobserve_application_id` (optional; fallback for `applicationId` if CMS config omits it)
- `app_log_openobserve_site` (required unless CMS config provides `site`; unauthenticated OpenObserve intake/proxy host, not the shell/page host or Teleport GUI host)
- `app_log_openobserve_site_allowlist` (optional; comma-separated hostnames/suffixes accepted from CMS-provided `site` for server-side direct intake fallback, default `.suncoast.systems`)
- `app_log_openobserve_service` (optional; defaults to `project_name`)
- `app_log_openobserve_env` (optional; defaults to `deployment_environment`)
- `app_log_openobserve_version` (optional; defaults to `app_build_version`)
- `app_log_openobserve_organization_identifier` (optional; default `default`)
- `app_log_openobserve_api_version` (optional; default `v1`)
- `app_log_openobserve_insecure_http` (optional; default `false`)
- `app_log_openobserve_proxy_rum_path` (optional; default `/api/default/rum/_json`)
- `app_log_openobserve_proxy_log_path` (optional; default `/api/default/logs/_json`)
- `app_log_openobserve_browser_rum_version` (optional; default `0.4.1`; used by the build hook to vendor `openobserve-rum.js`, its replay/profiling chunks, and `openobserve-logs.js`)
- `app_log_openobserve_npm_sdk_enabled` (optional; default `false`; set true only when using bundled npm SDK initialization instead of hosted scripts)
- `app_log_client_min_level` (optional; `debug|info|warn|error`, default `debug`)
- `app_log_client_rum_enabled` (optional; default `true` when OpenObserve RUM script URL is configured)
- `app_log_client_rum_min_level` (optional; default `warn`)
- `app_log_client_rum_event_name` (optional; default `suncoast.shell.log`)
- `app_log_client_rum_event_method_path` (optional; override global method path, for example `openobserveRum.addEvent`)
- `app_log_client_server_enabled` (optional; default `true`; sends client logs to `/api/log/events`)
- `app_log_client_server_min_level` (optional; default `warn`)
- `app_log_client_server_endpoint` (optional; default `/api/log/events`)
- `app_log_client_server_sample_rate` (optional; range `0..1`, default `1`)
- `app_log_client_server_batch_size` (optional; default `20`)
- `app_log_client_server_flush_ms` (optional; default `1500`)
- `app_log_client_server_max_queue` (optional; default `200`)
- `app_log_ingest_max_request_bytes` (optional; default `1048576`; max shell client-log request body size)
- `app_log_ingest_max_events` (optional; default `120`; max shell client-log events per batch)
- `app_log_forward_gcp_enabled` (optional; default `false`)
- OpenObserve RUM page config can optionally override client log wiring with `__forwardShellLogs`, `__logEventName`, and `__logEventMethodPath`.
- `app_google_ads_client_id` (optional ads client id)
- `app_html_cache_control` (optional browser HTML policy; default `public, max-age=0, must-revalidate`)
- `app_html_cdn_cache_control` (optional shared CDN HTML policy; default `public, max-age=60, stale-while-revalidate=604800, stale-if-error=604800`)
- `app_public_html_edge_cache_preview_hostname` (external app opt-in matched against its configured preview hostname; both channels warm their own configured hostname; set an empty string to disable it)
- `app_static_cache_control` (optional override for static asset cache header)
- `app_service_worker_cache_control` (optional override for generated service worker cache header)
- `app_content_version_check_enabled` (optional, default `true`)
- `app_content_version_endpoint` (optional, default `/api/cache/version`)
- `app_content_version_query_param` (optional, default `cmsv`)
- `directus_cache_ttl_seconds` (deprecated compatibility variable; cached app-shell content is persistent for user traffic)
- `directus_cache_allow_runtime_refresh` (optional, default `false`; break-glass origin fallback)
- `directus_cache_seed_on_miss` (optional, default `true`; first-request cache bootstrap when D1 is empty)
- `directus_media_proxy_endpoint` (optional, default `https://graphql.internal`)
- `directus_media_fetch_image_action` (optional, default empty; supports one or more comma-separated mutation names, and the Worker auto-discovers/falls back when not set)
- `directus_media_fetch_timeout_seconds` (optional, default `20`)
- `directus_media_fetch_max_bytes` (optional, default `52428800`)
- `directus_media_proxy_asset_path_prefix` (legacy passthrough setting; kept for compatibility)
- `directus_media_cache_control` (optional, default `public, max-age=31536000, immutable`)
- `cache_refresh_auth_issuer` (optional override; defaults to `https://<keycloak_auth_hostname>/realms/<keycloak_realm>`)
- `cache_refresh_auth_jwks_url` (sensitive recommended)
- plus existing non-secret app vars (`domain`, `project_name`, etc.)

By default, the template derives D1/R2 names from `project_name`:

- `d1_dev_cache_name` -> `<project_name>-dev-cache`
- `d1_prod_cache_name` -> `<project_name>-prod-cache`
- `r2_dev_media_cache_name` -> `<project_name>-dev-media-cache`
- `r2_prod_media_cache_name` -> `<project_name>-prod-media-cache`

During `initial-deploy.yml`, these are explicitly written to Terraform workspace
variables from a sanitized repository-name slug.

You can override any of the four names with explicit Terraform workspace variables.
Set `d1_dev_read_replication_mode` / `d1_prod_read_replication_mode` to match
your current D1 configuration (`disabled` or `auto`).
Keep `manage_r2_resources=true` for the workspace that owns bucket creation.
R2 cache buckets are managed by an idempotent Terraform `terraform_data`
provisioner that calls the Cloudflare R2 REST API. This avoids the AWS
provider's S3 `GetBucketLocation` read after create, which can intermittently
return not found against newly-created R2 buckets even though the bucket was
created. It also avoids AWS `force_destroy`, because Cloudflare R2 does not
implement the object-version listing API that the AWS provider calls for that
path. During destroy, the same script lists and deletes cache objects through
the Cloudflare R2 REST API before deleting each bucket.

For an existing Terraform Cloud workspace that already has older
`cloudflare_r2_bucket.media_cache_preview[0]` and
`cloudflare_r2_bucket.media_cache_production[0]` resources in state, or the
temporary AWS-backed `aws_s3_bucket.media_cache_preview[0]` and
`aws_s3_bucket.media_cache_production[0]` resources in state, remove those old
resource addresses from state before the first apply with the API-backed
bucket management. The next apply will adopt existing buckets by name or create
them if missing.

Run the applicable removals against the Terraform Cloud workspace state, not an
unrelated local state file:

```bash
terraform state rm 'cloudflare_r2_bucket.media_cache_preview[0]' || true
terraform state rm 'cloudflare_r2_bucket.media_cache_production[0]' || true
terraform state rm 'aws_s3_bucket.media_cache_preview[0]' || true
terraform state rm 'aws_s3_bucket.media_cache_production[0]' || true
terraform apply
```

If a workspace previously applied the AWS-backed bucket resources with
`force_destroy=true`, remove the old `aws_s3_bucket` state entries before
running a normal apply. Do not let Terraform plan a destroy of those old
AWS-backed resources; R2 does not support the AWS provider's force-destroy
object-version listing path.

If `keycloak_auth_dns_name` already exists in Cloudflare and is not in Terraform
state yet, import that DNS record before enabling `manage_keycloak_auth_dns_record=true`.
When `manage_keycloak_tunnel_config=true`, Terraform manages tunnel ingress config
for that tunnel id. Use a dedicated tunnel (or one shared config owner) to avoid
overwriting rules managed elsewhere.

`APP_LOG_OPENOBSERVE_PROXY_URL` must be set explicitly to your OpenObserve proxy base endpoint.
Set `APP_LOG_OPENOBSERVE_PROXY_HMAC_SECRET` (mapped from `app_log_openobserve_proxy_hmac_secret`) to the shared secret expected by `/v1/rum` and `/v1/logs`.
Set `app_log_openobserve_site` to the OpenObserve browser SDK intake/proxy host unless every CMS page config provides `site`. Do not set `site` to the shell/page host such as `www-preview.suncoast.systems`, and do not set it to the authenticated Teleport GUI host such as `openobserve.teleport.app.suncoast.systems`; those are not native browser intake hosts. For this deployment, use the OpenObserve origin proxy host `openobserve-origin.suncoast.systems`. When the fixed Worker variable is unset, the shell includes the CMS-provided `site` as `o2site` on browser SDK proxy requests only when it is not the current page host, and the server accepts that fallback only when the hostname matches `app_log_openobserve_site_allowlist`.
You can usually leave `app_log_openobserve_rum_endpoint`, `app_log_openobserve_logs_endpoint`, `app_log_openobserve_rum_script_url`, `app_log_openobserve_proxy_rum_path`, `app_log_openobserve_proxy_log_path`, and `app_log_client_server_endpoint` unset and rely on defaults.
OpenObserve is page opt-in by default: a page must set `analytics_openobserve_rum_script_url` or a non-empty `analytics_openobserve_rum_config` object. If both CMS fields are empty, the shell leaves OpenObserve out of that page unless `app_log_openobserve_global_enabled=true`.
For script-based CMS configuration, `analytics_openobserve_rum_script_url` may be either an absolute `http(s)` URL or a safe same-origin rooted path such as `/openobserve/openobserve-rum.js`; when an opted-in page leaves the script URL unset, the shell uses `APP_LOG_OPENOBSERVE_RUM_SCRIPT_URL`. When the resolved script URL points at `openobserve-rum.js`, the shell derives the sibling `openobserve-logs.js` URL automatically. The npm `prebuild` hook downloads the matching OpenObserve npm tarballs and writes generated browser SDK assets under `/public/openobserve/` before Next/OpenNext builds the deploy artifact, including the RUM replay/profiling chunks under `/public/openobserve/chunks/`. During vendoring, the RUM bundle's lazy replay/profiling chunk imports are patched to load from `/openobserve/chunks/` so session replay still works when the SDK is hosted under the shell app instead of the site root. Keep `app_log_openobserve_npm_sdk_enabled=false` for hosted-script deployments so the browser does not load both the npm SDK bundle and the hosted SDK scripts in the same runtime.
The browser SDK proxy forwards native OpenObserve intake paths from the `o2forward` query, including `/rum/v1/{org}/rum`, `/logs`, `/replay`, and `/profile`. It first tries the configured HMAC proxy, then falls back to direct server-side native intake through `APP_LOG_OPENOBSERVE_SITE` or the allowlisted SDK `o2site` fallback when the proxy does not support a native path. Session replay and profiling uploads use multipart `FormData`, not JSON, so any upstream proxy must preserve paths, query strings, raw request bytes, and `Content-Type`; the Teleport GUI host redirects these requests to the web launch flow and cannot be used for replay intake.

Use `npm run diagnose:hydration -- --url https://www.suncoast.systems/` after
deployment to inspect the initial HTML for common hydration risks such as
browser-repaired CMS markup, duplicate CMS ids, and third-party scripts injected
before React hydrates.

For preview workspace deploys, attach the same required secrets/variables (or variable
sets) to the preview workspace as production.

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

Apply Terraform (D1 + Worker deploy + optional custom domains):

```bash
cd terraform
terraform apply
```

In GitHub Actions (`.github/workflows/terraform-deploy.yml`):

- pushes to `prod` deploy the production Worker via Terraform workspace `<repo-name>`
- manual dispatch from `prod` can target the preview Worker via Terraform workspace `<repo-name>-preview`

Native packaging and store releases use the [shared store workflows](native/store/README.md).

## Cache Refresh Endpoint

```bash
curl -X POST "https://<app-domain>/api/cache/refresh" \
  -H "Authorization: Bearer <access_token>"
```

Modes:

- Default mode is controlled by `DIRECTUS_CACHE_REFRESH_MODE_DEFAULT` (Terraform variable `directus_cache_refresh_mode_default`), default `purge-and-refresh`.
- Override per call with query or JSON body:
  - `POST /api/cache/refresh?mode=refresh`
  - `POST /api/cache/refresh?mode=purge`
  - `POST /api/cache/refresh?mode=purge-and-refresh`
- JSON body also supports `purge_all: true|false` when `mode` is omitted.
- Cache rows are scoped by collection, app, site, release channel, slug, and language by default (`app-shell:<collection>:<app_id>:<site_key>:<release_channel>:<slug-or-all>:<language>`), so apps sharing an internal/external site boundary do not collide.
- Cache rows are persistent for user traffic. Directus edits should call this refresh endpoint to replace the cached render; empty caches can self-seed on first page hit when `DIRECTUS_CACHE_SEED_ON_MISS=true`.
- Optional `DIRECTUS_CACHE_KEY` supports tokens: `{collection}`, `{app_id}` (or `{app}`), `{site_key}` (or `{site}`), `{release_channel}` (or `{channel}`), `{slug}`, `{language}` (or `{language_code}`/`{locale}`), `{scope}`.
- Language-aware CMS content resolution is routed through the configured GraphQL endpoint. The shell app does not call resolver services directly.

### Post-deploy public HTML cache warming

For the external preview hostname configured in `app_public_html_edge_cache_preview_hostname`, Terraform warms public HTML after the final Worker version and its route are ready. The warmer waits for the expected build, then requests canonical, same-origin URLs from `/sitemap.xml` in the default language. The sitemap includes published articles when the Updates index and article template are public. Only pages that opt into shared caching in the CMS can enter the cache. Subscription lookups and authenticated requests continue to use the network.

The Terraform log reports cache outcomes and skipped URLs. Cloudflare serves cached content during request-triggered revalidation. An edge cache miss can still occur after eviction, on a different cache key, or when traffic reaches an unprimed location.

For eligible preview pages that enable background revalidation, `app_public_html_edge_min_stale_while_revalidate_seconds` sets a minimum window of seven days by default. The CMS still controls the fresh lifetime and stale-on-error window. Pages that disable stale-while-revalidate retain their configured policy.

## Scheduled Refresh Worker (Optional)

Use:

- `workers/cache-refresher/worker.ts`
- `workers/cache-refresher/wrangler.toml.example`

Typical Keycloak config:

- `TOKEN_URL = "https://auth-origin.suncoast.systems/realms/<keycloak_realm>/protocol/openid-connect/token"`
- `TOKEN_AUDIENCE = "<graphql-api-client-id>"`

Deploy refresher worker:

```bash
wrangler deploy --config workers/cache-refresher/wrangler.toml
```

## Terraform Note

Terraform now provisions:

- D1 cache databases (`CACHE` preview + production)
- Production Worker service + version + deployment (`cloudflare_worker` + `cloudflare_worker_version` + `cloudflare_workers_deployment`)
- Runtime bindings and secrets for the app Worker
- Optional Worker custom domain mappings (`cloudflare_workers_custom_domain` when `manage_worker_domains=true`)
- Worker route mappings (`cloudflare_workers_route` when `manage_worker_routes=true`)

Auth/JWKS defaults:

- `KEYCLOAK_REALM` is the canonical selector for `internal` vs `external` behavior across Terraform and worker runtime defaults.
- `DIRECTUS_AUTH_TOKEN_URL` resolves to the managed Keycloak tunnel URL when `directus_auth_token_url` is empty.
- `CACHE_REFRESH_AUTH_ISSUER` defaults to `https://<keycloak_auth_hostname>/realms/<keycloak_realm>` when `cache_refresh_auth_issuer` is empty.
- `CACHE_REFRESH_AUTH_JWKS_URL` resolves from `cache_refresh_auth_issuer` first (`<issuer>/protocol/openid-connect/certs`), then falls back to token URL derivation (`.../token` -> `.../certs`) when `cache_refresh_auth_jwks_url` is empty.
- `CACHE_REFRESH_AUTH_JWKS_TIMEOUT_MS` is set from Terraform variable `cache_refresh_auth_jwks_timeout_ms` (default `12000`).
- `CACHE_REFRESH_AUTH_JWKS_FETCH_MAX_ATTEMPTS` and `CACHE_REFRESH_AUTH_JWKS_FETCH_RETRY_BASE_MS` control per-URL JWKS retry behavior.
- `CACHE_REFRESH_AUTH_JWKS_STALE_MAX_AGE_MS` allows stale JWKS fallback when upstream cert endpoints are temporarily unavailable.
- Runtime auth verification also tries issuer-derived JWKS from the incoming token (`iss`) to handle auth host aliasing (`auth-origin` vs `auth`).
- Refresh endpoint retry controls are exposed via `cache_refresh_max_attempts` and `cache_refresh_retry_base_ms`.

## Browser Login Runtime

The shell owns the browser auth runtime. In-shell components use it directly, while MFEs use the token-free auth and credentialed-network services in `ShellRuntimeV1`:

- Floating profile button is rendered beside the widget dock.
- Guest state uses a default profile silhouette icon.
- Signed-in state uses profile `picture`/avatar (with deterministic fallback avatar URL when picture is missing).
- Browser login uses auth-gateway by default (`https://login.suncoast.systems/start` + `/v1/auth/exchange`).
- Login callback route remains `/auth/callback` and exchanges `gateway_code` (or configured code param).
- OIDC direct auth (`authorization_url` + `token_url`) remains available as fallback.
- Build stamp (`Build <version+sha@timestamp>`) is shown in the auth profile popup; if commit/timestamp are unavailable, it falls back to package version and Next build ID.
- Shell runtime schedules automatic session refresh about 1 minute before token expiry (max cadence 14 minutes).
- Shell (not MFE) shows a session-expiry modal starting ~2m30s before token expiry with refresh and log-out actions.
- Shell runtime enforces token-expiry logout at `exp` time (same auth logout flow as profile-menu sign-out), even if the modal is not visible.
- On force-login pages, an explicit sign-out keeps the tab signed out after the provider returns and across reloads. Select **Sign in** to start a new session. Expiry-driven logout keeps the normal force-login recovery flow.
- Browser auth writes a shared hint cookie (`suncoast_auth_present`) on `*.suncoast.systems` so sibling apps can auto-bootstrap sign-in and local sign-out sync when users move between apps.

MFE authentication API:

- `runtime.services.auth.getSnapshot()` returns token-free identity, roles, permissions, and session metadata.
- `runtime.services.auth.subscribe(listener)` observes identity changes without exposing credentials.
- `runtime.services.auth.requestSignIn()` / `requestSignOut()` delegate session lifecycle to the shell.
- `runtime.services.http` and `runtime.services.graphql` attach shell-owned credentials only for manifest-authorized targets.

Authentication and device information remain shell-private. MFEs receive only token-free identity and device snapshots through `ShellRuntimeV1` services.

MFE module access props (for `mfe-generic-remote`):

- Set `secured` (or `requiresAuth`) to `true` in module props to require an authenticated user before the MFE mounts.
- Set `requiredRole` to require a role found in JWT claims (`roles`, `realm_access.roles`, or `resource_access.*.roles`).
- Optional `unauthorizedMessage` customizes the denied text.
- Optional `hideWhenUnauthorized=true` hides the module slot instead of rendering denied text.
- These values can be provided at root or inside `security`, `input.security`, or `ui.security`.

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

## Agent discovery and MCP

Each deployed shell generates `/llms.txt` from the app's published Directus
pages. The file links to the public sitemap, catalog, and available APIs.
Its title and summary come from the public homepage or the catalog's reviewed
display name. Internal apps receive a minimal index without private links.

Connect an MCP client to `https://<app-host>/mcp` using Streamable HTTP.
`tools/list` returns capabilities for that host and release channel. Public apps
offer `list_public_pages` and `read_public_page` when enabled by their discovery
settings. The Website also offers `cms_updates` wherever its public Updates page
is published. Tool invocations use the public Markdown renderer and the same
fixed API handlers and input validation as the shell's public API.

Public APIs use the explicit site-scoped registry in
`src/lib/cms/public-cms-functions.ts`. Each registered API has a public
CMS page and is included in the generated OpenAPI document and agent indexes.
The status, roadmap, and changelog APIs use the reviewed server-rendered function
already configured for that page and release channel.

### Authenticated app tools

Platform Terraform gives each app environment an MCP resource URL at its
canonical `/mcp` endpoint. The generated `llms.txt` and AI Catalog link to
the MCP server card. Clients discover the OAuth realm through
`/.well-known/oauth-protected-resource/mcp`. The Keycloak app registry creates
the `mcp:<app-slug>` scope. The shell verifies the resource audience and app
scope, then exchanges the caller token through the existing auth gateway.

The Gravitee synchronizer generates tool descriptions and input schemas from
OpenAPI. Use the Gravitee `mcp.apps` label for app-owned APIs and
`x-suncoast-mcp.apps` on individual operations of shared APIs. The tool
catalog uses these app bindings and the Hasura Actions visible to the signed-in
caller. Each invocation validates the tool inputs and calls the fixed GraphQL
Action with that caller's credential. The API continues to enforce its
operation and data permissions.

Browsers that support WebMCP register the same tools after the page loads.
Public tools are available anonymously, and signed-in tools use the shell's
existing GraphQL session credential. Signing out removes the signed-in
registrations. Private tool schemas and results are only served through the
live catalog and execution endpoints.

## License

Original work in this repository is licensed under the
[GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`).
Third-party materials and files with separate license notices retain their own terms.

### Website support chat

Enable anonymous Channel Talk for an external website by setting `app_channel_talk`
in each managed Website Terraform workspace. `plugin_key` is the public Web plug-in
key. `workers_dev_subdomain` is the Cloudflare account label, without `.workers.dev`.
Use the same key for a shared inbox or a separate plug-in key in Preview.

```hcl
app_channel_talk = {
  plugin_key            = "<public Channel Talk plug-in UUID>"
  workers_dev_subdomain = "<Cloudflare account label>"
}
```

The manifest creates a small chat Worker for each enabled channel and supplies
its URL to the shared layout. The Website opens a sandboxed iframe only when a
visitor selects **Chat with support**. The Worker permits embedding only from
that channel's Website origin. It boots Channel Talk without account or profile
fields, and the Website keeps its Trusted Types policy. If Channel Talk's domain
allowlist is enabled, allow the chat Worker origins for the selected plug-ins.
The shell uses its existing `/contact` page as a fallback.
