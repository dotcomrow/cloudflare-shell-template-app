# Suncoast Internal Flutter app

Internal owns its Flutter entry point, feature packages, command definitions,
platform projects, and store profiles in this directory. Its entry point passes
its profile and module registry to the [shared Flutter shell](../../flutter/README.md).
The same Internal source builds for web, Android, iOS, macOS, and Windows.
The legacy browser client remains available on the root route during migration.

## Add an Internal feature

1. Build the screens in a package under `packages/`. Use the
   `suncoast_module_contract` service interface for GraphQL.
2. Add the package to this app's dependencies and register its stable ID in
   `lib/compiled_modules.dart`.
3. Enable the module in the environment's Directus configuration.
4. Build Internal for the intended platform. An Internal feature change does
   not require edits to the shared Flutter package.

## Suncoast theme and feature designs

Use the `suncoast_ui` package for Flutter apps. Its light and dark themes,
page spacing, status chips, and confirmations are the shared defaults.
They use the blue accent and neutral surfaces already present in Internal
and Signal. The Directus-rendered public website keeps its web theme.

An app can pass its own color scheme, text theme, card shape, and page layout
to `suncoastTheme`, or install a complete light and dark theme in
`SuncoastApp`. A feature can use custom widgets and layouts from a designer
while sharing the app's navigation, sign-in, and service contracts. Review
designer-supplied screens at phone and desktop sizes, with large text and
both brightness settings. Keep platform integrations behind the shell
when using the same feature package on web and installed devices.

## Internal Apps controls

Deployment controls start or cancel a managed app deployment through the
existing platform operations. They watch the Kafka receipt over the shared
GraphQL WebSocket and refresh deployment status while the controls are open.
Android releases are scoped to the app record for Internal Preview, matching
the web controls. The same store workflow provides unsigned builds, signed
builds, Internal testing uploads, history, and bundle links. Active builds
refresh every 30 seconds for up to 30 minutes while the release screen stays
open. The user can refresh history manually at any time. Use a signed
test build to verify the live controls and permissions before broader rollout.

## Internal browser cutover

The legacy Internal app is the reference for feature coverage. Keep its root
route during the migration and exercise the Flutter client at `/flutter/`.

| Area | Flutter migration |
| --- | --- |
| Apps | Inventory, draft editing, deployment controls, history, and Internal Preview Android releases are implemented. Compare app retirement, authentication registration, release scopes, and remaining store workflows against the web controls. |
| Organization | Register `internal.organizations` in the Directus module list for each environment that enables organization creation and editing. Check that Apps uses the saved defaults. |
| Runtime | Register `internal.runtime` in Directus to enable canary summaries, latest run details, and manual canary runs. Verify the summary and run receipt against the existing Runtime page. |
| Overview | Register `internal.overview` for live Apps, Runtime, and Systems totals and recent deployments. Legacy account and registry activity remains with the Auth and MFEs migration. |
| Systems | Register `internal.systems` for monitored hosts, health, storage, hardware, services, ports, and file and service logs. Compare collector results with the legacy view. Its diagnostic history and advanced filters remain to be ported. |
| Billing, Billing pages | Port cloud spending, application offers, processor configuration, and billing rules. |
| Auth, MFEs | Port account and app management, registry version selection, publication, and environment promotion. |
| Notifications, Communications | Port delivery tests, templates, previews, senders, and campaigns. Check actionable notifications on installed clients. |
| Preferences and PWA tools | Port user preferences and the sync, operations, and realtime diagnostics that administrators use. |

Before changing the default browser route, verify these workflows with the
same roles in Internal Preview on phone and desktop layouts. Verify bookmarks,
Google sign-in return paths, shared GraphQL operations, and unfinished work
after reconnecting. Keep the previous release available for rollback during
the preview cutover. Remove the legacy frontend after the default Flutter
route and the production deployment are verified.

## Versioned Directus configuration

In Directus Content Items, publish `native-modules-v1` for the site's existing
site key and release channel with translation disabled. For Internal Preview
use `internal` and `preview`. Its Content JSON contains a version number and a
list of compiled module IDs and labels. The shared shell serves the validated
document at `/.well-known/suncoast-modules.json` on each configured app hostname.
A failed or incompatible read uses the bundled navigation. Configuration
contains display data and must never contain executable code or credentials.
Keep module IDs and existing GraphQL contracts stable for installed clients.

Images are optional entries in the same Directus record. Upload the file in
Directus Files, then configure an image slot with its file UUID and alternative
text. For example, the shared sign-in screen reads
`images.sign-in-logo` with the fields `file_id` and `alt`. The app loads the
selected file through the same app hostname's `/assets/<UUID>` route. Each
site and release channel can choose its own files. Existing clients ignore
image slots they do not support. Store launcher images need to be packaged
from Directus assets when the corresponding build workflow supports it.


## Build and test

Use Flutter 3.50.3. Run `flutter pub get --enforce-lockfile`, `flutter analyze`,
and `flutter test` from this directory. The required Native compatibility check
runs these checks and builds all five targets. Run **Native client checks**
manually to retain build artifacts for all five targets in one run. It produces
a web build, unsigned Android bundle, iOS simulator build, macOS debug app,
and a Windows release executable with its dependencies. Use the appropriate
store workflow for signing and publication.

For a managed browser deployment, add `"web": {"client": "flutter"}` to the
app's `store/<channel>.json` profile. The existing `flutter` section supplies
its display name. The
deploy executor supplies the app origin, gateway origin, and gateway app slug
from the app's deployment configuration. Preview and production profiles
opt in independently. Internal Preview is the first enabled profile.

The shared deployment builds Flutter after OpenNext and serves it at
`/flutter/` on the configured app origin using the existing same-origin
GraphQL WebSocket proxy. That path receives the Google callback and validates
the state saved in the current browser tab. The original browser app keeps
its root route during migration.

The Google Play workflow's `managed` client reads the reviewed
`store/<channel>.json` profile. Set `android.client` to `flutter` and provide
the name, app hostname and gateway settings in `flutter`. The Android package ID
comes from the same profile the signing job uses. The build uses these settings
for the compiled client and Android sign-in association. The Android workflow compiles this app workspace. Internal Preview is the
first enabled Flutter profile.

The build retains the existing Play package and monotonic version codes. The
preview publisher uses its configured testing track. Configure the preview
host's Android association with the certificate Google Play uses to sign APKs
for that package. The explicit `web-wrapper` client remains available for a
rollback.

For a separate sideload test, the workflow supports `app=internal`, `release_channel=preview`,
`mode=sign`, `client=flutter-pilot` from reviewed `prod`. This builds a signed,
sideloadable APK in the regular preview signing environment. The separate
package `systems.suncoast.internal.preview.flutterpilot` uses the preview
hostname's Android association for the upload-key certificate. The APK is a
review artifact with no store upload step. Verify live Google sign-in, app details, and deployment history on a device.

Apple HTTPS sign-in requires a signed app, an Apple Associated Domains record,
and iOS 17.4 or macOS 14.4 or newer. Apple and Microsoft Store signing and
packaging for Flutter are later steps. Windows Google sign-in still needs a
supported gateway callback.
