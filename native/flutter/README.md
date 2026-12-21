# Internal Preview native pilot

One Flutter source tree builds for Android, iOS, macOS, and Windows. The
pilot covers Google sign-in and the read-only Apps list. Application screens
are rendered by Flutter. Google sign-in uses the operating system's
authentication surface. Windows currently opens to an availability message
until the auth gateway supports a secure desktop callback.

## Compatibility contract

The web shell and its JavaScript MFEs continue to serve browsers. Native modules
are registered in Dart and shipped in store releases. Both clients use the same
GraphQL operations and existing backend authorization. The native shell owns
one authenticated, multiplexed WebSocket. Modules use the shell's services.

The bundled `config/internal-preview.json` is a version 1 example of the module
configuration that Directus can provide. It selects from compiled module IDs
and may change their order and labels. This pilot reads its bundled copy. A
published Directus source is a follow-up before live configuration is enabled.
An older app ignores module IDs and fields it does not understand and uses its
bundled defaults for unsupported versions or unusable navigation. Keep IDs
stable. Add fields and modules compatibly within an existing version, and retain
an older version until older supported clients have been upgraded. Configuration
contains data such as labels and ordering. It must never contain executable code,
HTML UI, credentials, or service endpoints.

The `Native compatibility` check aggregates analysis, contract tests,
phone-width and desktop-width widget tests, and build checks for all four
targets. Make it a required check for the release branch once the initial
workflow has run. Store publishing has a separate review and signing flow.

## Preview verification

Use Flutter 3.50.3. In this directory run:

```sh
flutter pub get --enforce-lockfile
flutter analyze
flutter test
```

Device testing for Google sign-in requires verified Android App Links and
Apple Associated Domains for the pilot's signed app IDs. The HTTPS sign-in
callback requires iOS 17.4 or macOS 14.4 or newer. Verify sign-in and the live
Apps list on signed builds before switching any store workflow to Flutter.
The Windows build check compiles the Windows app. Microsoft Store packaging,
auth, and signing need separate device validation. The pilot does not publish
or upload any store build.
