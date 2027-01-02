# Store builds for managed apps

The shared template keeps one workflow for Google Play, one for the iOS and
Mac App Stores, and an optional Windows packaging workflow. The browser shell
continues to build through its existing path. Keep the app experience mobile
first and verify sign-in and notification actions on devices before releasing.

## App profiles

For Flutter apps, create `native/apps/<app>/store/<preview|production>.json`
next to the app project in its repository. Existing wrapper apps use
`native/store/profiles/<app>/<preview|production>.json`. Each profile selects the native projects and
store identities for that app. Use separate store identities for preview and
production whenever testers connect to a different app origin.

Set the `SUNCOAST_NATIVE_APP_SOURCES` repository variable to a JSON map such as
`{"example":"dotcomrow/example-app"}`. Use a separate Contents-read credential
for those repositories in `SUNCOAST_NATIVE_APP_SOURCE_TOKEN`. Each workflow
checks out the app's reviewed `prod` source before reading its profile.
Android signing checks the app commit against the unsigned build before
loading Vault credentials and preserves the package ID and version sequence.

The checked-in template supplies the shared iOS app, notification reply libraries,
and release tooling. The profile points to a Gradle application, Xcode target,
or Windows packaging project. Those projects contain the app name, version,
origin, icons, platform entitlements, and association settings. The app's
Android project can include the shared [Android reply module](../android/README.md).
The shared Apple reply package is under `native/apple`.

Example of the profile shape. Replace these paths and identifiers with the
managed app's actual project settings.

```json
{
  "app": "internal",
  "release_channel": "preview",
  "android": {
    "project": "apps/internal/android",
    "module": ":app",
    "package_id": "systems.suncoast.internal.preview",
    "bundle": "app/build/outputs/bundle/release/app-release.aab",
    "track": "internal",
    "key_alias": "upload"
  },
  "ios": {
    "project": "native/apple/ios/App.xcodeproj",
    "scheme": "Suncoast",
    "bundle_id": "systems.suncoast.internal.preview",
    "display_name": "Suncoast Internal Preview",
    "app_host": "internal-preview.suncoast.systems",
    "gateway_host": "login-internal.suncoast.systems",
    "gateway_app_slug": "internal-preview",
    "version": "1.0.0"
  },
  "macos": {
    "project": "apps/internal/apple/Internal.xcodeproj",
    "scheme": "Internal-macOS",
    "bundle_id": "systems.suncoast.internal.preview",
    "team_id": "ABCDE12345",
    "connect_key_id": "FGHIJ67890",
    "connect_issuer_id": "f77cdbd8-851f-45de-9297-f6eb6083ae40",
    "export_options": "apps/internal/apple/Mac-ExportOptions.plist"
  },
  "windows": {
    "project": "apps/internal/windows/Internal.sln",
    "architecture": "x64"
  }
}
```

## Capabilities

Use **Apps → Capabilities** in Internal to set Push Notifications and
Associated Domains for each app's Preview and Production releases. The
settings live in the app's Directus configuration under
`nativeStore.capabilities.preview` and `nativeStore.capabilities.production`.
Use app default to keep the setting from the reviewed source.

Internal Preview release controls read the saved Preview setting at dispatch.
For an approved manual store run, select the app and environment in Internal,
copy its saved workflow settings, and paste them into the workflow's
`capabilities` input. That snapshot contains the app key, environment and
boolean settings. Keep signing credentials in Vault and package identities
and hostnames in the reviewed store profile.

- Google Play applies these settings to the Android manifest before the bundle
  is built. Enabling them requires an existing Firebase message handler or
  HTTPS App Links handler, respectively.
- Apple workflows apply the entitlements to the archive and check signed
  output. Signing also checks the registered bundle capabilities and, on iOS,
  the distribution provisioning profile. APNs delivery requires app enrollment
  and server routing in addition to signing.
- Windows applies the app URI handler to the MSIX manifest. Push requires a
  reviewed WNS app and COM activator identified by `wns_com_class` in its store
  profile. Verify the domain association file for the package identity.

Android and Apple builds require any associated domain used by native sign-in.
Every store requires a reviewed build target for that app and environment.

## Build and upload

Dispatch from the shared template's `prod` branch. Choose `build` to
produce a downloadable artifact, `sign` to prepare an Android bundle for
manual upload, or `upload` to submit to the configured store. Signing and
upload check that the reviewed commit is still the head of `prod`. Preview
Play uploads use a test track. Apple preview releases should use the preview
App Store Connect record and TestFlight.

- **Google Play** compiles unsigned bundles in the shared Android Docker
  image on a GitHub-hosted Linux runner. Sign and upload jobs download the
  unsigned artifact from the same workflow run. They execute on the
  Vault-capable Linux x64 PVE runner. Set `SUNCOAST_PLAY_RUNNER_LABEL` if
  the runner label differs from `pve`. The signing job downloads and
  verifies Java 17 and the Vault CLI into the runner's temporary directory.
  It uses the runner's `VAULT_ADDR` when set, or the existing loopback
  tunnel by default. The signing job exchanges its GitHub OIDC identity for a
  short-lived Vault token tied to its release environment and mode. Deploy the
  Google Play Vault roles from `k8s-teleport` before using sign or upload mode.
  Only the upload role can read the Play publisher credentials. Automated
  uploads also need OpenSSL on the runner.
  Upload mode submits an edit to the configured track.
  For a new Play Console app,
  choose Android's `sign` mode to download the signed AAB for the first
  release in Play Console. This mode reads the upload keystore and passwords
  from Vault. It makes no Play Developer API calls and does not need the
  publishing service account. Enroll in Play App Signing and upload the
  signed AAB to Internal testing in Play Console. After that initial release,
  configure the publishing service account and use `upload` for the next
  version. [Google Play's Edits API prerequisites](https://developers.google.com/android-publisher/edits/).
- **iOS** archives on a GitHub-hosted Mac with Xcode 26. The upload runner
  signs and exports using the app profile and Vault-backed Apple Distribution
  certificate and provisioning profile. See the [iOS setup](#ios-setup).
- **macOS** builds on a GitHub-hosted Mac from the configured shared Xcode
  scheme. A macOS upload needs a configured app record, signing setup,
  and export options. The same Mac upload runner is used for both platforms.
- **Windows** packages an opted-in Visual Studio project on a Windows
  runner. Flutter targets keep their x64 ZIP and additionally produce an MSIX
  when launched from Internal with a saved Windows Store identity. Configure
  the Store ID, package identity name, package publisher and publisher display
  name for each environment in Apps. The Windows build uses the selected saved
  hostname and identity, the reviewed app name and the app's `web/icons/Icon-512.png`.
  Download the MSIX for the matching Partner Center listing. Microsoft signs the
  package during Store distribution. First publication is completed in Partner
  Center before later Store submissions can use its publishing API.

## Windows Store updates

Use the saved Windows Store identity for the environment in Internal Apps.
For a new listing, choose **Build package** and upload the MSIX to its first
Partner Center submission. Complete the listing and age rating sections, submit
it for certification and publish it.

The Windows Store Vault roles in `k8s-teleport` allow the existing PVE runner
to read the account-wide `native-store-windows-publisher-credentials`. The
KV `value` is JSON with `tenant_id`, `client_id`, `client_secret` and `seller_id`.
The Windows workflow's `verify` mode checks access and the selected product's
identity with read-only requests. After the first publication, choose **Submit
update to Microsoft Store** in Internal Apps. The workflow updates the x64 MSIX
from the last published submission, preserving the listing and other packages.
It stops if a submission is already pending. Microsoft certifies and processes
accepted updates according to the product's publishing settings.

## iOS setup

The checked-in profiles build iPhone and iPad apps with a minimum of iOS 17.4.
Set `"client": "flutter"` in the iOS profile to build the app-owned Flutter
workspace and scheme. The resulting app renders the Flutter screens and uses
the sign-in configuration of the selected hostname. The legacy profiles package
a web client. Both use Apple's system browser session and the existing Suncoast
gateway for sign-in, then resume through the shell callback.

| Workflow app | Preview bundle ID | Production bundle ID |
| --- | --- | --- |
| `internal` | `systems.suncoast.internal.preview` | `systems.suncoast.internal` |
| `www` | `systems.suncoast.www.preview` | `systems.suncoast.www` |
| `research` (Signal) | `systems.suncoast.signal.preview` | `systems.suncoast.signal` |

Run `python3 native/store/setup_app.py APP CHANNEL ios` or
`python3 native/store/setup_app.py APP CHANNEL android` after staging the
managed app source to generate the console setup fields from its release
profile. Android profiles can include `play_signing_sha256_fingerprints`
with the public Play **app signing** fingerprints to generate the matching
Directus Asset Links payload. Enter the first app record and register the
first bundle in Play Console, then use the shared release workflow for updates.
Store declarations and agreements are handled in each provider's console.

Repeat these steps for each app and channel that will ship.

For the Internal production Flutter app, use **Apple production signing Vault
access** on `prod`. The default `check` verifies access to the six shared Vault
values. Use `prepare` with a reviewed managed app to register its Apple bundle
identifier and Associated Domains, and to print its App Store Connect fields
and Directus sign-in mapping. The operator still creates the initial app
record in App Store Connect. The signing workflow uses GitHub's standard
`macos-26` image. Use `sign` to verify a signed Internal build, or
`testflight` to upload it for internal testers. Signing keys and certificates
used by the job stay in temporary files, and the workflow does not retain a
signed GitHub artifact. The upload checks the App Store Connect record and the site's
`webcredentials` association before signing. Assign the uploaded build to an
internal group in TestFlight to make it available to testers.

Both TestFlight workflows generate notes from the reviewed source and confirm
that App Store Connect returns the saved What to Test text for the exact build.
If a run fails after upload, use the version and build number in the error to
find the existing build in App Store Connect.
To retry notes on that build, run the same workflow in `testflight-notes`
mode with the build number and native source commit from the original build
log. The current reviewed native source must match that commit. The workflow
regenerates and verifies the notes on the existing build without an upload.

1. Sign in to [Apple Developer](https://developer.apple.com/account/) and
   [App Store Connect](https://appstoreconnect.apple.com/). Confirm the
   membership is active and accept any agreement Apple presents.
2. Register an explicit App ID with the profile's bundle ID and enable
   **Associated Domains**. [Register an App ID](https://developer.apple.com/help/account/identifiers/register-an-app-id/).
3. Create the iOS app record in App Store Connect with that App ID. Use a
   unique SKU such as the bundle ID. [Add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/).
4. Use the environment's shared Apple Distribution certificate. For the
   first app in that environment, export the certificate and private key as
   a password-protected PKCS#12 file. The workflow retrieves the App Store Connect
   provisioning profile from Apple and creates it when the registered App ID has
   no valid profile for the shared certificate. [Apple profile API](https://developer.apple.com/documentation/appstoreconnectapi/post-v1-profiles).
5. For the first app in each environment, create a team App Store Connect
   API key with the Admin role for profile creation and binary uploads. Record its Key ID
   and Issuer ID and save the `.p8` file. Reuse that environment's key for
   subsequent apps. Team keys apply across apps in the team. [App Store Connect API setup](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api/).
6. Store the values in Vault using the names below. All Apple builds and
   uploads use GitHub-hosted `macos-26` runners; there is no self-hosted Mac
   requirement or Vault CLI dependency. The upload opens a temporary
   Teleport tunnel using GitHub OIDC, obtains only the selected channel's
   six signing values from Vault, verifies that access to the opposite
   channel and secret metadata is denied, revokes the Vault token, and
   closes the tunnel before invoking the signing/export code. The exact
   shared workflow and `prod` ref must be allowed by the reviewed Teleport
   and Vault release roles in `dotcomrow/k8s-teleport`. Merge and reconcile
   those manifests before using hosted upload. The shared workflow
   supports `mode=verify` to prove channel-isolated access from a hosted Mac
   without building, signing, or uploading an app.
7. After deploying the shared shell, publish the Apple association in
   Directus and verify it on the profile's app hostname. The exact record
   format is in the [shell README](../../README.md#apple-associated-domains).
8. For an iOS profile with `"app_host_source": "directus"`, start the
   build or upload from **Internal → Apps** for the intended channel.
   Internal resolves the saved hostname and sends the workflow a snapshot
   bound to the app and channel. Remove `app_host` from this profile.
   To change a hostname, save the new app settings before starting the build.
   The same snapshot sets the launch hostname and the Associated Domains
   for that archive. The reviewed profile identifies the bundle and signing
   target.

   Inspect the unsigned archive before starting an upload. Profiles using the
   previous workflow can run **Apple App Store build and upload** from `prod`
   with platform `ios`, the app and channel, and `mode=build` or `mode=upload`.
   The workflow uses the configured version and a build number derived from
   the workflow run and attempt.
9. Check that Apple processes the build, enable it for internal testers
   in TestFlight, and verify sign-in, navigation, and the app's mobile
   workflow on an actual device. Complete the required app metadata,
   privacy details, screenshots, export-compliance answers, reviewer access,
   and relevant login and billing policy review before submitting a production
   build for App Review. The workflow uploads the binary. App Review and
   customer release are explicit steps in App Store Connect.
   [App Store Connect workflow](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-workflow/).

### Apple export compliance

Managed apps use only exempt encryption. Review encryption in the app and
its dependencies before recording the declaration in each Apple store
profile. For a Flutter iOS app, add this field to its `ios` target.

```json
{
  "export_compliance": {
    "info_plist": "Runner/Info.plist",
    "uses_non_exempt_encryption": false
  }
}
```

For other targets, use their Info.plist path relative to the Xcode project
or workspace folder. The shared build writes `ITSAppUsesNonExemptEncryption`
before signing and verifies it in the archive before upload.
App Store Connect uses that declaration for the new build.
[Apple export compliance documentation](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations).

## Vault values

Each Vault entry is under `secret/data/` and has a single `value` field. For Android and iOS,
prefix each suffix below with `native-store-preview` or
`native-store-production`. Every app uses the same credentials for its
environment. Store preview and production values separately.

| Secret name suffix | Value |
| --- | --- |
| `-play-upload-keystore` | Base64 Android upload keystore containing the `upload` alias |
| `-play-upload-store-password` | Keystore password |
| `-play-upload-key-password` | Upload key password |
| `-play-publisher-service-account` | Google Play publishing service-account JSON |
| `-apple-team-id` | Apple Developer Team ID |
| `-apple-connect-key-id` | App Store Connect API Key ID |
| `-apple-connect-issuer-id` | App Store Connect API Issuer ID |
| `-apple-connect-private-key` | Contents of the App Store Connect `.p8` API key |
| `-apple-distribution-p12` | Base64 PKCS#12 distribution certificate and private key |
| `-apple-distribution-password` | Distribution PKCS#12 export password |

For example, Internal Preview uses
`secret/data/native-store-preview-play-upload-keystore` and
`secret/data/native-store-preview-apple-distribution-p12`. App Store Connect supplies
the profile for the exact App ID and shared distribution certificate for that environment.
App Store Connect
team API keys are scoped by role across the account. GitHub and Vault separate
the preview and production credentials used by the release process.

Register the shared Android upload certificate for each Play package and use
the environment's Play service account with app-specific grants. Moving an
existing app to a different upload key requires a Play upload-key reset.

Persist values in the approved secret backing store and grant read access to
the environment's release identity. If old app-prefixed values already exist,
populate the new paths with the same registered credentials before switching.
The Apple release credentials are separate from the APNs key. Pull request
checks build unsigned archives without store credentials.

