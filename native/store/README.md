# Store builds for managed apps

The shared template keeps one workflow for Google Play, one for the iOS and
Mac App Stores, and an optional Windows packaging workflow. The browser shell
continues to build through its existing path. Keep the app experience mobile
first and verify sign-in and notification actions on devices before releasing.

## App profiles

Create `native/store/profiles/<app>/<preview|production>.json` for each
managed app and release channel. Each profile selects the native projects and
store identities for that app. Use separate store identities for preview and
production whenever testers connect to a different app origin.

The checked-in template supplies the notification reply libraries and release
tooling. The profile points to your Gradle application, Xcode app target, or
Windows packaging project. Those projects contain the app name, version,
origin, icons, platform entitlements, and association settings. The app's
Android project can include the shared [Android reply module](../android/README.md).
The shared Apple reply package is under `native/apple` once the Apple action
change is merged.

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
    "project": "apps/internal/apple/Internal.xcodeproj",
    "scheme": "Internal-iOS",
    "bundle_id": "systems.suncoast.internal.preview",
    "team_id": "ABCDE12345",
    "connect_key_id": "FGHIJ67890",
    "connect_issuer_id": "f77cdbd8-851f-45de-9297-f6eb6083ae40",
    "export_options": "apps/internal/apple/iOS-ExportOptions.plist"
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

## Build and upload

Dispatch from the shared template's `prod` branch. Choose `build` to
produce a downloadable artifact, `sign` to prepare an Android bundle for
manual upload, or `upload` to submit to the configured store. Signing and
upload check that the reviewed commit is still the head of `prod`. Preview
Play uploads use a test track. Apple preview releases should use the preview
App Store Connect record and TestFlight.

- **Google Play** builds unsigned bundles on a GitHub-hosted Linux runner.
  Signing and upload use the Vault-capable PVE runner. Set
  `SUNCOAST_PLAY_RUNNER_LABEL` to its existing label if it differs from
  `pve`. Install Java 17, Android SDK 36, Python 3.10 or later, OpenSSL,
  and the Vault CLI on that runner. The app's Gradle wrapper builds an
  unsigned release bundle. The workflow signs it with the upload key and
  submits an edit to the configured track. For a new Play Console app,
  choose Android's `sign` mode to download the signed AAB for the first
  release in Play Console. This mode reads the upload keystore and passwords
  from Vault. It makes no Play Developer API calls and does not need the
  publishing service account. Enroll in Play App Signing and upload the
  signed AAB to Internal testing in Play Console. After that initial release,
  configure the publishing service account and use `upload` for the next
  version. [Google Play's Edits API prerequisites](https://developers.google.com/android-publisher/edits/).
- **iOS and macOS** build archives on a GitHub-hosted Mac with Xcode 26.
  For uploads, assign the label in `SUNCOAST_APPLE_RUNNER_LABEL` to a Mac
  runner with Xcode 26, Python 3.10 or later, the Vault CLI, and Vault access.
  The default label is `vault`. Supply a shared Xcode scheme, an existing
  App Store Connect app record, and that target's App Store export options.
  The upload uses Xcode-managed or preinstalled distribution signing.
  App Store Connect handles TestFlight distribution, review, and release.
- **Windows** packages an opted-in Visual Studio project on a Windows
  runner. Download the Store package and use the matching Partner Center
  record for submission. Microsoft signs the package during Store
  submission.

## Vault values

The upload runners use their existing Vault authentication. Each entry is
under `secret/data/` and has a single `value` field. Replace
`<app>-<channel>` with the selected profile's app and channel.

| Secret name suffix | Value |
| --- | --- |
| `-play-upload-keystore` | Base64 Android upload keystore |
| `-play-upload-store-password` | Keystore password |
| `-play-upload-key-password` | Upload key password |
| `-play-publisher-service-account` | Google Play publishing service-account JSON |
| `-apple-connect-private-key` | App Store Connect API key PEM |

Keep the upload key and store credentials in the approved persistent secret
backing store. Allow the upload runner to read only the entries for its
assigned app and channel. The Apple upload key is separate from the APNs key
that sends notifications. The Apple key needs permission to upload the build
and use the signing setup for that app. Pull request checks exercise the release tooling with fixtures and use no
store credentials.
