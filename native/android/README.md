# Android notification replies

## Internal Preview app

The `:app` target packages the startup assets and a checksum-pinned Internal
Operations UI bundle. The WebView uses the Internal Preview origin for live
app pages, authentication state, and the shell-owned GraphQL/WebSocket
transport. When the shell requests the pinned bundle, the app supplies its
packaged copy. Other module versions follow the shell's normal loader.

Google login opens in the system browser. The callback requires a verified
Android App Link for `/auth/callback` with the Google Play app-signing SHA-256
certificate registered for Internal Preview in Directus. The app checks a
one-time state value before returning the callback to the shell.

Build with `./gradlew :app:check :app:bundleRelease` from `native/android`.
The shared Google Play workflow uses app `internal` and channel `preview`.
The current target packages the shared reply library. Native push registration
and an authenticated delivery worker are separate integration work.

Add the `reply` module to the Android app project and include it as a Gradle
dependency. Use API 36 for Play builds. The shared notification action supports
Android 7.0 and later.

For an authenticated staff notification, create the **Reply** action with
`FeedbackReplyAction.create` and add it to a private Android notification.
Pass the topic ID, release channel, and request UUID used by the shared
feedback service. Android displays the text field through RemoteInput and
delivers the reply to an explicit broadcast receiver. Android 12 and later
require device authentication when the action is invoked.

Subclass `FeedbackReplyReceiver` in the app and declare the receiver with
`android:exported="false"` in the application manifest. In `enqueueReply`,
use durable background work to forward the validated text through the
signed-in app's shared GraphQL operation. Use the request UUID to deduplicate
retries and update the notification after confirmation. Server permissions and
recipient lookup remain authoritative.

Register the app installation through the shared notification service after
consent. Construct the actionable notification in the Android app when the
native push event arrives. The Gradle module contains the action and validated
callback. An app still needs its push registration, authenticated reply
worker, and UI for reading the conversation.
