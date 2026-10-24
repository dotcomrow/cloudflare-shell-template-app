# Legacy MFE migration

The first migration target is `mfe-internal-operations`. Migrate it without a big-bang runtime cutover:

1. Replace duplicated local interfaces with imports from this package.
2. Keep the current registry export and mount signature through a legacy adapter.
3. Inject `ShellRuntimeV1` alongside existing globals; do not remove globals yet.
4. Route new code through contract services.
5. Migrate authentication and authorized HTTP/GraphQL/realtime calls before removing raw-token access.
6. Migrate browser notification registration to `NotificationService` before removing the notification global and MFE service-worker fallback.
7. Copy existing local-storage configuration and preferences into versioned `StorageService` namespaces; retain rollback reads for one release window.
8. Declare every actual command, event, capability, origin, cache policy, and offline behavior in the v1 manifest.
9. Run the conformance suite in warning mode, then enforce after preview and production verification.
10. Remove legacy globals only after runtime telemetry reports no consumers.

Do not background-sync administrative mutations simply because the Sync service exists. Each operation must be separately classified and supplied with an idempotency key, conflict policy, foreground requirement, and confirmation requirement.
