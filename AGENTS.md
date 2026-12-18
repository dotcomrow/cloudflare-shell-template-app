# Agent guidance

## Shell application transport contract

Applications and micro-frontends built for this shell must use the shell-owned
runtime services. Do not create an application-owned GraphQL client, call
`new WebSocket(...)`, or open a direct connection to `/graphql`.

The intended steady state is at most two shared `platform-graphql` WebSocket
connections per page and endpoint:

1. A shell-only browser-subscription lane for resolve, upsert, reconcile, and
   keep-alive operations that require server-held browser ownership proof.
2. One general lane that multiplexes every MFE/runtime GraphQL query, mutation,
   durable-operation watch, and realtime subscription.

MFE code uses `runtime.services.graphql.execute(...)` for GraphQL request/response
work and `runtime.services.realtime.subscribe(...)` for ongoing updates. GraphQL
execution defaults to the shared WebSocket. Set `transport: "http"` only when the
declared target does not support GraphQL WebSockets; it is not the normal
`platform-graphql` path. Declare exact targets and realtime operation names in
the module manifest, pass the module/runtime abort signal, and never handle or
persist GraphQL credentials in the MFE.

The shell owns authentication, token exchange, ownership proof, protocol
negotiation, heartbeat checks, reconnect backoff, credential-rotation reconnects,
safe replay, payload limits, and cleanup. Applications must reconcile an
authoritative snapshot after a realtime connection opens or reopens, apply only
newer revisions, and use bounded polling only while realtime is unavailable.

HTTP remains appropriate for the initial document and assets, authentication
exchange, telemetry, explicitly declared non-GraphQL HTTP targets, targets that
do not support GraphQL WebSockets, and the shell's emergency same-origin
browser-subscription fallback. Do not replace those concerns with another
application-owned socket.

When validating an app, confirm that active `/graphql` connections settle at no
more than the two shared lanes, multiple operations are multiplexed on the
general lane, browser-subscription operations stay on their dedicated lane, and
a forced close or credential refresh reconnects without sustained socket fan-out.
DevTools may retain closed historical entries; count active connections.

See [the realtime contract](packages/shell-contract/docs/REALTIME.md) and the
[browser push architecture](README.md#browser-push-notifications) for the
authoritative integration details.

## Public agent discovery

Keep agent discovery and Markdown negotiation in the shared shell. Use published
Directus content and the reviewed public function registry as the sources.
Protected pages, signed-in browser state, and unpublished content must stay
outside public discovery and the browser's read-only agent tool. Register a
new service capability only when the corresponding service is implemented
and its access model has been verified.

## Mobile builds for managed apps

Keep Android and iOS GitHub Actions in this shared shell template. Both
workflows must be available to every app provisioned from the template. Reuse
the platform build steps and take the target app, hostname, identifier, and
release environment from app-specific configuration. Fetch shipping credentials
and signing material through the approved secret provider for the target app.
