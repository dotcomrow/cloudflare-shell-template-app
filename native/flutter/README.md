# Internal Preview Flutter pilot

One Flutter application builds for the browser, Android, iOS, macOS, and
Windows. The pilot covers Google sign-in and the read-only Apps list. Flutter
renders the shared screens. Platform launchers and a small auth and transport
adapter handle OS and browser differences. Windows Google sign-in awaits a
supported gateway callback. The existing browser application remains available
while its workflows move to the shared Flutter source.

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
runs these checks and builds all five targets.

The browser output is `flutter build web --base-href /flutter/`. Serve the
generated files at `/flutter/` on Internal Preview. That path also receives the
Google callback and validates the state saved in the current browser tab. Since
it is an independent Flutter shell, it owns one GraphQL WebSocket for its
screens. The existing React shell continues to own its own page's transport.

The Google Play workflow's `managed` client builds the Flutter AAB for
Internal Preview in build, sign, and upload modes. It retains package
`systems.suncoast.internal.preview` and the existing workflow's monotonic version
codes. The preview publisher uploads only to the Internal testing track.
The preview host's Android association must include the certificate Google
Play uses to sign APKs for that package. Other app profiles retain their
configured build. The explicit `web-wrapper` client still builds the prior
Internal Preview wrapper if needed for a rollback.

For a separate sideload test, the workflow supports `app=internal`, `release_channel=preview`,
`mode=sign`, `client=flutter-pilot` from reviewed `prod`. This builds a signed,
sideloadable APK in the regular preview signing environment. The separate
package `systems.suncoast.internal.preview.flutterpilot` uses the preview
hostname's Android association for the upload-key certificate. The APK is a
review artifact with no store upload step. Verify live Google sign-in and the
Apps list on a device.

Apple HTTPS sign-in requires a signed app, an Apple Associated Domains record,
and iOS 17.4 or macOS 14.4 or newer. Apple and Microsoft Store signing and
packaging for Flutter are later steps.
