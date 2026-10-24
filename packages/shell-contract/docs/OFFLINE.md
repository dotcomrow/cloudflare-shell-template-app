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

Connectivity APIs are hints. A failed request is the authoritative signal, and modules must render a deliberate offline/degraded state rather than treating `navigator.onLine` as proof.

Conflict policies are part of the operation contract. `manual` or `reject` is the safe default when merging could change business state.
