# Browser notifications

`runtime.services.notifications` owns permission, installation registration, native Web Push presentation, foreground delivery, and click routing for one installed shell application. A notification may include a default application URL, a large image, and up to three declarative actions.

## Email enrollment and routine communications

Protocol 1.8 adds `enroll({ email })` and `setRoutineNotificationsEnabled(enabled)`. The shell owns the browser permission prompt, installation ownership proof, and persistent browser-to-email link; modules receive only the normalized email, validation state, and reversible routine-communication state in `NotificationContext`.

Enrollment remains pending until the CRM confirmation event validates the email. Disabling routine notifications preserves the browser endpoint for high-priority and urgent delivery. Modules must call `enroll` directly from a user gesture when permission may be requested and must not persist browser ownership proofs themselves.

## Portable payload

Send plain-text `title` and optional `body`. Put presentation fields in `message.options` and navigation data in `message.data`:

```json
{
  "title": "Export ready",
  "body": "The customer export is ready to download.",
  "options": {
    "image": "/media/export-ready.png",
    "imageAlt": "Completed export illustration",
    "actions": [
      { "id": "open", "label": "Open export", "url": "/exports/42" },
      { "id": "history", "label": "View history", "url": "/exports" }
    ]
  },
  "data": {
    "url": "/exports/42",
    "tone": "success"
  }
}
```

URLs are declarative, same-origin application routes. Notification payloads never transport executable JavaScript. The body URL is the required fallback because browsers and operating systems may omit action buttons. The worker truncates actions to both the contract limit of three and the runtime `Notification.maxActions` value. Images, action icons, action buttons, and platform layout are best-effort.

## Foreground behavior

When the service worker finds a visible window for its own origin, it sends `suncoast-shell:notification-received` to that window instead of intentionally creating a native notification. The shell converts the message to its standard toast, including the image and actions. The internal and external sites remain isolated because they have separate origins, workers, and push subscriptions.

Modules can observe normalized foreground messages with `subscribeReceived`. They can observe a native body or action click with `subscribeInteraction`. The shell owns default navigation, so a module should subscribe only when it needs additional application state updates or telemetry.

Web Push requires user-visible behavior on some browsers. A browser may display a generic notification when a worker suppresses native presentation. Therefore foreground toast replacement is best-effort. A strict exactly-one foreground/native decision requires an authenticated foreground transport and server-side presence routing before Web Push is sent.

## Security

- Treat title, body, labels, and image alternative text as plain text.
- Use only same-origin routes for body and action navigation.
- Do not put tokens, credentials, secrets, or sensitive personal information in notification payloads or URLs.
- Authorization is re-evaluated by the destination application; an action is navigation, not authority.
- Applications must remain correct if an image or action button is omitted.
