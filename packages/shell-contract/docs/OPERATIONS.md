# Durable server operations

`SyncService` and `OperationService` have different durability boundaries. Sync retains an eligible browser request until a named backend accepts it. Operations represent work that the backend has durably accepted and may execute later as capacity becomes available.

## Acceptance boundary

A successful `submit()` result means the backend committed both the operation record and a transactional outbox record. It does not mean a Kafka publish, worker lease, or business side effect has completed. A backend must not return an accepted receipt before that transaction commits.

The backend processes operations at least once. Every replayable operation therefore requires a stable idempotency key that is enforced by both the ingress and the handler. Result projection is idempotent by operation ID and progress sequence.

## Application declarations

Every operation is declared in the module manifest with an exact type, semantic version, handler, request/result/progress schemas, safety classification, priority policy, size limits, timeout, maximum queue age, attempt limit, foreground rule, and confirmation rule. The shell rejects undeclared types, versions, priorities, unsafe offline submissions, and missing required idempotency keys or confirmations.

Modules use logical operation types. They never select Kafka topics, consumer groups, reply topics, credentials, or physical worker instances.

## Lifecycle

The portable lifecycle is:

`accepted -> queued|scheduled -> leased -> running -> succeeded|failed|cancelled|expired|dead-lettered`

Retryable failures may enter `retry-scheduled`. Cancellation of running work is cooperative: `cancel-requested` records intent until the handler confirms `cancelled` or reaches another terminal state.

Queue position and estimated start time are advisory. Applications must label them as estimates and continue to restore authoritative state with `get()` or `list()`.

## Offline and mobile behavior

Only declarations with `offlineEligible: true` may be submitted through the browser SyncService, and those declarations must require idempotency. The local queue entry is removed after the backend returns an accepted operation receipt. From that point, the server operation record is authoritative.

Foreground clients observe progress through `subscribe()`. The shell owns the authenticated `graphql-transport-ws` connection, performs an initial authoritative read, deduplicates streamed receipts, and falls back to bounded polling while the realtime route is unavailable. A suspended PWA restores nonterminal work through `list()` and may receive a shell-owned push notification for important terminal transitions. Realtime delivery is never the source of truth.

Management views and installed applications use `listPage()` to restore larger operation histories without an unbounded response. The cursor is opaque to modules. `watch()` observes a manifest-scoped filtered set of operations, performs an initial authoritative page when requested, deduplicates revisions, and uses the same authenticated realtime-first/bounded-polling behavior as `subscribe()`. A module must never build its own Kafka consumer or receive Kafka credentials.

## Resource and workflow modeling

Requests may identify the logical resource being changed and may link to a parent operation. Declarations constrain accepted resource kinds. Receipts can expose the root and parent IDs, a child-state summary, warnings, safe navigation links, and the actions the backend currently permits. This supports deploy pipelines, fan-out maintenance work, imports, exports, and other long-running workflows without embedding product-specific fields in the transport.

Progress has a monotonic sequence and may include a phase, current/total counts, unit, percentage, plain-language message, and schema-defined payload. Applications must tolerate missing progress and non-linear phase changes. The receipt remains authoritative.

Results declare an expiry when they are temporary. A declaration may retain queryable operation results for at most seven days; longer-lived business artifacts belong in their owning data store and are referenced by a safe receipt link. Terminal notification preferences are constrained by the declaration, and the backend remains authoritative for authorization and delivery eligibility.

## Backend requirements

A conforming implementation provides:

1. Transactional operation and outbox persistence.
2. Schema and authorization enforcement before acceptance.
3. Per-user, tenant, application, handler, and global admission limits.
4. Bounded retry with explicit retryability and jittered backoff.
5. Handler-isolated routing so one handler cannot consume and discard another handler's work.
6. Idempotent projection of progress and terminal results.
7. Expiration, cancellation, dead-letter, audit, and trace records.
8. Metrics for queue depth, oldest age, acceptance rate, worker utilization, retries, failures, and end-to-end latency.

Kafka retention is not the user-facing result store. Operation state and results must remain queryable for the declared retention window even after Kafka records expire.
