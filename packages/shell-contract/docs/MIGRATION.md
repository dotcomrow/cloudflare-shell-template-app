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

## Contract 1.2 cache cutover

Contract 1.2 is additive for modules that used the 1.1 cache boundary. Existing public `put`, `match`, and key/namespace invalidation calls continue to work. To adopt the complete boundary:

1. Add stable invalidation `tags` to cache policies whose source data can change independently of the cache key.
2. Set `maxAgeSeconds`, and use `staleWhileRevalidateSeconds` only with the `stale-while-revalidate` strategy.
3. Set `maxEntries` when the host default is not appropriate; read the runtime cache capability limits before assuming a maximum.
4. Use `private` only for authenticated, non-sensitive data. Tenant, subject, and session isolation are host-owned and cannot be disabled.
5. Keep tokens, secrets, and other `sensitive` values network-only; persistent cache calls for them fail closed.
6. Treat `match` misses as normal after sign-out, session rotation, expiry, eviction, or explicit invalidation.

No legacy cache fallback is required. Modules whose supported contract range already includes `1.2.0` do not need a new build unless they begin using the new `tags` field.

On first initialization, this host deletes the superseded public-only compatibility cache. Existing entries therefore become cold misses and are refetched under the locale-aware 1.2 scope; private or sensitive data was never valid in that legacy cache.
