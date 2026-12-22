# Android notification replies

Add the `reply` module to the Android app project and include it as a Gradle
dependency. Use API 36 for Play builds. The shared notification action supports
Android 7.0 and later.

Run `./gradlew :reply:check` here to verify the common library.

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
