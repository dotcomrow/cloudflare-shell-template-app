# Offline and synchronization rules

PWA capability does not mean every operation is safe offline. Every content document and module declares an explicit offline fallback and cache classification.

## Recommended defaults

| Work | Default |
| --- | --- |
| Immutable versioned bundles and icons | Cache first |
| Public Directus content with revision/content hash | Stale while revalidate or network first |
| Authentication/session endpoints | Network only |
| Authenticated API and GraphQL data | Network only |
| Drafts and UI preferences | Namespaced storage with schema migrations |
| Idempotent writes with an idempotency key | Eligible for explicit queueing |
| Deploy, update, delete, publish, promote, billing, or send actions | Foreground only; never automatic replay |

Cache keys for CMS documents must include application ID, site key, release channel, slug, locale, and revision/content hash. Private caches must also include tenant/user identity where applicable.

Cache implementations enforce classification independently of application code. Public entries may persist according to their declared strategy. Private entries require an authenticated subject, receive tenant/user/session scope automatically, and are purged when that identity changes. Sensitive entries and `network-only` policies cannot be passed to persistent cache storage.

`maxAgeSeconds` defines the fresh window. `staleWhileRevalidateSeconds` extends only a `stale-while-revalidate` entry's readable window; it does not initiate a network refresh by itself. `maxEntries` applies least-recently-used eviction within the namespace and active security scope. The current host defaults it to 250 and caps the effective limit at 1,000; modules should inspect the cache capability limits rather than assume a host-wide ceiling. Tags allow explicit invalidation and do not weaken key or identity isolation.

Connectivity APIs are hints. A failed request is the authoritative signal, and modules must render a deliberate offline/degraded state rather than treating `navigator.onLine` as proof.

The toast service remains available offline because it is local presentation. A toast action does not make its underlying operation offline-safe; the module must still use the HTTP, GraphQL, sync, or operations policy appropriate to that work.

Conflict policies are part of the operation contract. `manual` or `reject` is the safe default when merging could change business state.

## Synchronization operation declarations

An MFE that requires `sync` must declare each allowed operation under its capability configuration. A declaration contains a stable type and version, description, safety classification, allowed execution kinds, allowed named targets, exact HTTP methods/paths or GraphQL operation names, and whether foreground execution or confirmation is required. Undeclared operation types and request substitutions fail closed.

Queue records contain only JSON payloads and named-target request descriptors. They must never contain bearer tokens, refresh tokens, cookies, API keys, or credential headers. The shell reacquires the current identity and credentials at execution time and scopes records by application, site, release channel, module, and authenticated subject.

Operations that declare `requiresConfirmation` must be enqueued with `{ confirmed: true }` only after the application has obtained an explicit user confirmation. Retrying one requires a new confirmation through `retry(id, { confirmed: true })`. The host also verifies that foreground-required work is submitted, retried, and flushed from a visible document. The confirmation flag is not authorization; the receiving service remains authoritative.

The browser implementation must use durable storage, recover interrupted `running` records through an expiring lease, coordinate across tabs, and publish every state change through `subscribe()`. Background Sync is an optimization rather than the only trigger: implementations also flush on startup and when connectivity returns.

Retry requires all of the following:

1. The operation safety is `read` or `idempotent-write`.
2. Idempotent writes include a stable idempotency key honored by the receiving API.
3. The returned contract error is explicitly retryable and its code is allowed by the operation retry policy.
4. The operation has not expired and has attempts remaining.

Identity changes purge pending queue records from the prior scope. Applications must not use synchronization as a substitute for server-side authorization or transactional business workflows.
