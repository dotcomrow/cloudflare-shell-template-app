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

## Store and browser releases for managed apps

Design the shared interface mobile first. Verify core workflows at phone widths
and keep them usable with desktop window resizing, keyboard navigation, and
pointer input. Continue to publish the browser app alongside the store builds.

Use the shared `suncoast_ui` Flutter theme and controls as the app defaults.
Allow an app's design to replace palette, typography, spacing, and shapes
and let features implement custom layouts. Verify designer-supplied
screens at relevant viewport sizes and with large text.

For each managed app distributed through stores, maintain one Flutter
application codebase that builds for the web, Android, iOS, macOS, and Windows. Share
screens, navigation, application logic, and service contracts across targets.
Keep platform-specific code focused on operating system integrations, such as
sign-in, notifications, secure storage, and application lifecycle.

Render startup, navigation, and core workflows inside the installed app with
Flutter. Build the same Flutter screens for the browser and use the shared
web shell for hosting and web-specific platform integration. Use platform credential APIs for sign-in where supported. If a
provider requires an external authorization surface, use the system
authentication session and return through a verified app callback.

Keep the Google Play, iOS App Store, Mac App Store, and Microsoft Store build and
publish workflows available through this shared template. Use the required
toolchain and runner for each target, and keep packaging and signing specific to
the platform. Read managed app hostnames from Directus for the selected app
and channel. Keep package or bundle identifiers, store targets, and signing
requirements in the reviewed release profile. Fetch publishing credentials
and signing material through the approved secret provider for each target. In Android
release reports, include a scannable QR code for the verified install or tester
opt-in URL.

Generate release notes in the shared store workflows from the reviewed app
source. Keep raw commit messages and repository paths out of store notes.
Use a platform profile's reviewed `release_notes` list for app-specific
wording.

Managed apps may use only encryption that qualifies for export exemption.
Keep this requirement in mind when adding or updating dependencies. After
reviewing the app and its dependencies, set `uses_non_exempt_encryption` to
`false` in each Apple store profile's `export_compliance` section. Set
`info_plist` to the app's Info.plist path relative to the Xcode project or
workspace folder. Keep the declaration accurate for both preview and production.

Use one account identity, shared GraphQL operations, and Kafka for service
messaging across the clients. Keep preview and production routing separate.
The shared native runtime owns authentication and the GraphQL WebSocket.
Route app screens and platform integrations through that runtime.

Keep the shared Flutter host and runtime in `native/flutter`. It owns the
module service contract and may depend on reusable UI and integration packages.
The shared package must never import an application's feature packages, page
registry, app defaults, or platform project.

Keep each Flutter app's entry point and platform project under
`native/apps/<app>` in that app's repository. The app owns its feature
packages, stable module IDs, and app-only operation definitions. Its entry point
passes its profile and module registry to the shared shell package. Features use
the module service contract for GraphQL. Compile the same app features for web
and the native stores.

Keep app projects, app-specific screens, and app launchers out of the shared
shell repository. Build consumers from separately reviewed app source and use
a generic consumer for the shell's cross-platform compatibility check.

When changing a shared shell capability, check its web and Flutter behavior.
Use the [Flutter shell parity inventory](docs/flutter-shell-parity.md) to
track capability gaps and the tests that demonstrate equivalent behavior.

Use the [shared device capability plan](docs/flutter-device-capabilities.md)
when an app needs device access, accelerated graphics, or local inference.
Share typed capability interfaces and reusable integrations. Keep permission
declarations, feature behavior, and required hardware or model assets scoped
to the consuming app. Verify actual capability availability, denied access,
and lifecycle behavior on the release targets.

Use Directus to configure compiled Flutter modules through versioned data.
Keep module IDs and the GraphQL contracts used by installed releases stable.
Make compatible additions within a version and support older versions during
rollout. Ignore unknown module IDs and fields, and use bundled defaults for
unsupported versions. Add new executable modules in a store release.

For native client changes, require the compatibility tests and build checks
for the web, Android, iOS, macOS, and Windows. Test both phone and desktop layouts and
verify platform integrations on signed builds before publishing. Run the
existing browser checks for changes to contracts that both clients use.

Register each eligible browser or native app installation through the shared
notification service and respect the user's saved device preference.

For actionable notifications, use the platform's native reply control where
supported. Send replies through the shared authenticated operation and check
the account's permissions on the server. Provide the same signed-in composer
in the app and browser for devices that open the notification instead.
