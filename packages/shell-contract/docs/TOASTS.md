# Shell-owned toast service

`runtime.services.toasts` is the common boundary for transient in-application feedback. It is distinct from `notifications`, which manages browser permission, Web Push registration, badges, and delivery outside the active application window.

## When to use a toast

Use a toast for concise feedback that does not require a modal interruption:

- successful saves, queueing, publishing, or synchronization;
- warnings about degraded or deferred work;
- actionable errors with retry or details buttons;
- shell update availability;
- background work that completed while the user remained in the application.

Do not use a toast as the only presentation for destructive confirmation, long-form errors, durable operation history, validation attached to a form field, or information that must remain discoverable after dismissal.

## API behavior

`show` accepts plain-text content, an optional validated compact `iconUrl`, and an optional validated illustrative `imageUrl`. Hosts must render `subject`, `body`, `imageAlt`, and action labels as text and must not interpret HTML, Markdown, or script content. When `iconUrl` is absent, the host chooses the icon for `neutral`, `info`, `success`, `warning`, and `error`; semantic tone always controls the accessible color treatment. Compact icons are decorative because the subject and tone carry the status meaning. Images without meaningful alternative text are treated as decorative.

`durationMs` controls automatic dismissal. Hosts clamp unsafe values to their published limits. `persistent: true` disables the timer and should be reserved for actionable or important states. Hover, keyboard focus, and document invisibility pause an active timer. A module-scoped `dedupeKey` updates the existing toast instead of adding another.

Actions use stable IDs and labels. `disabled` is presentation-only; application and backend authorization remain authoritative. `dismissOnSelect` defaults to `true`. Set it to `false` for asynchronous work, then call `update` or `dismiss` after the action completes. The optional `onAction` callback is bound only to that toast and is removed when the owning module unmounts or its signal aborts.

## Ownership and limits

- A module can update, dismiss, clear, and subscribe only to its own toasts.
- Deduplication keys are scoped to the application, module, and module instance.
- The current host permits at most three visible toasts per owner and five globally.
- Each toast permits at most three actions.
- Unmounting a module dismisses its remaining toasts and removes action callbacks.
- The shell may evict the oldest non-persistent toast when a bounded queue is full.

These limits are advertised in the `toasts` capability grant. Applications must not depend on a toast remaining visible for correctness.

## CMS-rendered website pages

Trusted scripts rendered as part of a CMS website page use the same service through `window.SuncoastShell.services.toasts`. This is a deliberately restricted browser facade; it does not expose authentication credentials or the other MFE services.

The facade is normally ready before a user can interact with the page. Code that runs during initial document parsing must also listen for `suncoast-shell:browser-api-ready` so it does not race shell hydration:

```js
function showSaved(api) {
  void api.services.toasts.show({
    tone: "success",
    subject: "Changes saved",
    body: "Your website preferences were updated.",
  });
}

if (window.SuncoastShell) {
  showSaved(window.SuncoastShell);
} else {
  window.addEventListener("suncoast-shell:browser-api-ready", (event) => {
    showSaved(event.detail);
  }, { once: true });
}
```

The browser facade has one CMS-page owner scope, so its toasts share the same per-owner quota. MFEs must use `runtime.services.toasts`, which keeps ownership and lifecycle isolated per module instance.

## Accessibility

Use `polite` for routine information and success, `assertive` only for errors that require immediate awareness, and `off` when another accessible surface already announces the same state. Action buttons must remain keyboard reachable. The host provides a visible dismiss control, pauses timers during interaction, and respects reduced-motion preferences.

## Security and privacy

Toast text is visible to anyone viewing the screen and may be captured by screenshots, recordings, or telemetry. Do not include credentials, tokens, secrets, full payment data, medical details, or unnecessary personal data. Report technical diagnostics through the telemetry service and show a safe, actionable summary to the user.

## Example with asynchronous action

```ts
const shown = await runtime.services.toasts.show({
  tone: "warning",
  subject: "Upload paused",
  body: "Reconnect to continue the upload.",
  persistent: true,
  dedupeKey: "upload-paused",
  actions: [
    { id: "retry", label: "Retry", appearance: "primary", dismissOnSelect: false },
    { id: "cancel", label: "Cancel" },
  ],
}, {
  signal: runtime.signal,
  onAction: async ({ toast, actionId }) => {
    if (actionId !== "retry") return;
    await runtime.services.toasts.update(toast.id, {
      tone: "info",
      subject: "Retrying upload",
      body: "Waiting for the server...",
      actions: [],
      persistent: true,
    });
    // Run the application operation, then update or dismiss the toast.
  },
});
```
