# Apple notification actions

Include `SuncoastAppleNotifications` in a native app target for iPhone or Mac.
Internal is the first app intended to receive and answer Signal feedback alerts.
After setting the app's `UNUserNotificationCenter` delegate, call
`FeedbackReplyAction.register()` to add the category alongside any app-specific
categories. Use `FeedbackReplyAction.reply(for:)` in the delegate's response
handler. Only the feedback text action is accepted and the action requires
device authentication.

Send the following routing fields in the APNs notification. The display text can
be a generic alert because the feedback itself is private.

```json
{
  "aps": {
    "category": "SUNCOAST_SIGNAL_FEEDBACK",
    "alert": {
      "title": "New Signal feedback",
      "body": "Reply to the submitter from this notification."
    }
  },
  "signal_feedback": {
    "version": 1,
    "topic_id": "123",
    "release_channel": "preview",
    "request_id": "f77cdbd8-851f-45de-9297-f6eb6083ae40"
  }
}
```

The app must send the decoded reply through its signed-in GraphQL session. The
server must authorize the staff account, look up the original recipient from
the topic ID and environment, and use the request ID for safe retries. Device
authentication and APNs payload fields do not grant the app server-side access.
