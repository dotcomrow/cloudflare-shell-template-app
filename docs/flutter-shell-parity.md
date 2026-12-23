# Flutter shell parity

The shared Flutter host owns platform integrations for all apps. App screens
and their business operations belong in their app repositories. Review changes
to the web and Flutter hosts together when they affect a shared capability.

The [device capability plan](flutter-device-capabilities.md) tracks new reusable
native and browser integrations, including graphics and on-device AI.

| Web shell capability | Current Flutter coverage | Gap and verification needed |
| --- | --- | --- |
| `auth` | Google sign-in, verified app callback, shell-held credentials and sign-out | Windows callback, token-free identity snapshot and seamless session renewal. Test session expiry and sign-out on every target. |
| `cache` | Directus module configuration and images are loaded by the shared host | Shared public and account-scoped caches, TTL, size limits and invalidation. Test tenant isolation and cache invalidation. |
| `device` | Shared platform and lifecycle snapshots, explicit clipboard actions, and Android/iOS selection haptics | Add opt-in network and hardware integrations as apps need them. Verify actual lifecycle transitions, browser clipboard policy, and mobile haptics on installed builds. |
| `events` | No general module event service | Shared typed events with scoped ownership, listener cleanup and stable delivery. Test module removal and account changes. |
| `graphql` | One authenticated socket for every module, with bounded messages, an acknowledgement deadline, idle heartbeat and reconnect backoff | Credential rotation, target declarations and limits confirmed across modules. Test concurrent requests, a dead socket and expired credentials. |
| `http` | Bounded, shell-owned JSON reads for bootstrapping | Manifest-declared non-GraphQL targets and scoped credentials where required. Verify origin and redirect restrictions. |
| `navigation` | Shared drawer, theme overrides, Directus module configuration and a startup surface using the existing CMS splash image while restoring the session | Deep-link handling, restoration of the requested screen and module-level readiness after navigation. Test app links and startup on installed builds. |
| `network` | Opt-in device link and transport status observes platform changes and refreshes on foreground. GraphQL independently detects stalls and replaces its socket. | Verify offline, online, and resume transitions on installed builds. Resume eligible app operations through their existing GraphQL receipts. |
| `notifications` | Shared backend contracts and platform reply code | Connect Flutter installation registration, saved device preference, foreground delivery, badge and native actions. Test Favorite and All devices on installed builds. |
| `operations` | Shared Kafka-backed commands and durable receipts over GraphQL | Restore pending operations on restart and cover supported cancellation. Test a lost acknowledgement without duplicate command execution. |
| `preferences` | Shared Material theme with system brightness | Shared user and device preferences, controls and persistence. Verify scope, reload and account changes. |
| `realtime` | Shared GraphQL subscriptions and bounded receipt recovery | Explicit reconnect state, authoritative snapshots before deltas, cancellation on view close, and subscription grants. Test stale revisions and reconnect while data changes. |
| `storage` | No general module storage adapter | Shared app, release channel, module and account scoping, expiry and logout clearing. Test isolation and interrupted writes. |
| `sync` | Durable operation result tracking while the client is active | Persist only declared replay-safe operations and reconcile on reconnect and resume. Test ordering and idempotence across app restarts. |
| `telemetry` | Configurable Flutter RUM for startup, screen views, GraphQL timing and uncaught Dart errors | Verify each platform and version in OpenObserve. Native session replay is configurable per app. Assess structured logs and native crash capture separately. |
| `toasts` | App-level controls and feedback | Shared, accessible in-app toasts with bounded queues, action handling and cleanup. Test rapid updates and transitions between modules. |
| `updates` | Store build workflows and Flutter web source revision marker | Show versions and history, and add platform-appropriate update cues and dirty-work protection. Verify actual store update flows. |

Use the published Directus `images.startup-splash` slot for Flutter startup
artwork. The host can also use the configured sign-in logo or the web shell's
CMS splash image. A missing image does not delay sign-in or initial rendering.

Keep public CMS rendering and discovery, service workers, browser cookie
policies and Web Push in the web host. Provide equivalent app behavior through
the relevant platform APIs where it applies.

## Flutter RUM configuration

Set `rum` on the app's published `native-modules-v1` Directus record. For
example, use the following configuration on the Internal Preview record.

```json
{
  "application_id": "internal-preview",
  "environment": "preview",
  "sample_rate": 100
}
```

This is the value of the `rum` property, alongside `version`, `modules`, and
optional `images`. Use the corresponding application ID and environment for
production. An absent property or a sample rate of zero disables collection.
Sampling is per app launch. Events share the same ephemeral session and carry
the Flutter platform, environment, and build identifier when supplied by the
release workflow.

The client forwards fixed event fields and the signed-in user's RUM tags to its
shell's existing RUM route. GraphQL documents, variables, and tokens stay out of
the event payload.

After a reviewed shell build and configuration update, launch the installed
app, switch screens, and run a GraphQL operation. Check the matching service
and environment in OpenObserve Experience → RUM and confirm the expected
platform and build before enabling collection in production.

The web and Flutter runtimes attach the sampled RUM session ID to the
first-party GraphQL connection as `suncoast.rum_session_id` baggage. It is an
opaque telemetry label. The GraphQL async publisher can carry it in the Kafka
envelope and log it with the accepted request ID. The RUM Traces tab separately
requires per-operation trace IDs and exported OpenTelemetry spans.

### Native session replay

Set `rum.session_replay` to `true` to record the app's foreground Flutter
screens and interactions throughout each sampled RUM session. Set
`sample_rate` to `100` to include every session in that app and environment.
The setting applies across modules, navigation, and dialogs on Android, iOS,
macOS, and Windows. Use the same Directus setting for each app that should
record. No native app feature package needs to add recording code.

The default player reconstructs a layout from geometry and pointer markers.
To include the actual Flutter UI and readable text, set
`rum.session_replay_mode` to `"visual"` for an app release that opts in via
`runSuncoastApp(visualReplayReviewed: true)`. Before opting in, mark credentials
and app-owned sensitive output, such as user records, logs, message bodies, or
private images, with `SuncoastReplayMask` from `package:suncoast_ui/replay_mask.dart`.
Keep the mask around the protected value or content area so nearby labels and
controls stay visible. Apply the mask to private content rendered in an overlay
as well as to content in the main widget tree.

The shell masks standard sensitive fields, including passwords, card numbers,
card security codes, one-time codes, recognizable credentials, and explicitly
marked content before encoding a frame. Ordinary text, including selectable
text, normal inputs, and email addresses, remains visible. The screenshot stays in
memory while solid masks are applied. Only the masked image is sent to OpenObserve.
The recorder reduces the image resolution before falling back to geometry for
oversized frames. It uses geometry when it cannot safely redact the image. It captures one frame per second and
pauses outside the foreground.

External OAuth windows, other apps, OS dialogs, and content rendered by a
platform view are outside the replay surface. Flutter Web continues to send
RUM events and traces, and existing browser replay uses its own SDK.

Replay segments go through the shell's existing RUM intake. Open a sampled
session in OpenObserve and use **Replay** for the visual timeline and
**Traces** for the associated GraphQL calls. Both use the same RUM session ID.
