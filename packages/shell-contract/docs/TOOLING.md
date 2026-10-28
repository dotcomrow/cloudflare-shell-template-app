# Guidance for application-building tools

Use this order when generating or modifying a shell-hosted application:

1. Read `catalog/contract.catalog.json` to discover services, failure behavior, schemas, and policy documents.
2. Select the smallest required capability set. Mark a capability `required` only when the module cannot render a useful degraded state without it.
3. Create a module manifest that passes `schemas/module-manifest.schema.json` and `validateModuleManifest`.
4. Define props, commands, responses, and events with separate versioned JSON Schemas. Do not use prose as the only payload contract.
5. Use `ShellRuntimeV1.services`; do not discover `window` globals, read shell token storage, register another root service worker, or call an undeclared origin.
6. Give every asynchronous operation an `AbortSignal`, timeout, correlation ID, and explicit retry decision.
7. Classify data before storing or caching it. `sensitive` is network-only; private caches require authenticated user scope and identity-change purging. Declare bounded retention and invalidation tags when cached data can become stale independently of its key.
8. Classify every mutation as read, idempotent write, or destructive. Destructive work must be foreground-only and explicitly confirmed.
9. Implement unmount cleanup for listeners, subscriptions, polling, timers, observers, and transient DOM.
10. Test unavailable optional capabilities, authentication expiry, offline startup, reconnect, update-ready while dirty, quota errors, and version incompatibility.
11. Use `runtime.services.toasts` for transient feedback; do not generate MFE-owned toast containers or arbitrary HTML notification globals.

## Generation constraints

- Generate JSON-compatible props and payloads only. Functions, DOM nodes, class instances, and tokens cannot cross module boundaries.
- Never generate direct access-token, ID-token, or refresh-token fields in module props or service interfaces.
- Prefer named targets such as `platform-graphql` or `module-registry` over absolute URLs in application code.
- Prefer immutable module versions and bundle integrity. Never silently substitute a preview artifact for a missing production artifact.
- Preserve legacy adapters during a migration until the host and all consumers pass conformance tests.
- Treat the TypeScript API, JSON Schema, runtime validator, examples, and catalog as one release unit. A change is incomplete when those artifacts disagree.

## Expected failure handling

All asynchronous shell services return `ContractResult<T>`. Generated code must handle `ok: false`, branch on stable error codes, and show a useful degraded state. Do not parse human-readable error messages to make control-flow decisions.

Retries require both `error.retryable === true` and an operation-specific policy. Retrying a destructive or non-idempotent operation without an idempotency key is forbidden.

## Generating synchronization code

When a module uses `runtime.services.sync`, tools must generate all of the following as one coherent unit:

1. A manifest `sync.configuration.operations` declaration for each stable operation type, including exact named targets and HTTP method/path or GraphQL operation-name allowlists.
2. A `SyncOperation` whose type, version, safety, execution kind, named target, foreground rule, and confirmation rule exactly match that declaration.
3. A JSON-only payload and HTTP or GraphQL execution descriptor using a named target.
4. An operation-specific retry policy. Idempotent writes also require a stable idempotency key that the receiving API actually honors.
5. UI for queued, running, succeeded, failed, cancelled, and conflict receipts where those states affect the user.
6. Explicit confirmation before calling `enqueue(operation, { confirmed: true })` for confirmation-required work.
7. Cancellation and manual retry controls when the product workflow permits them. A retry of confirmation-required work must obtain confirmation again.

Do not place authorization, cookie, token, or API-key headers in an execution descriptor. Do not relabel a mutation as `read`, or change the runtime operation policy without publishing a corresponding manifest revision. A module should use `list()` to restore queue state after mount and `subscribe()` for subsequent changes.

## Generating durable operation code

Use `runtime.services.operations` only for backend work that has its own durable lifecycle after request acceptance. Generate the manifest operation declaration, request/result/progress schemas, idempotency behavior, queued/running/terminal UI, cancellation behavior, state restoration, realtime subscription, and a polling fallback as one coherent unit. Do not expose Kafka topics, consumer groups, reply topics, or broker credentials to module code.

Offline-eligible operation submissions must first use `SyncService` with the same stable idempotency key. The local sync record is complete when the backend accepts the durable operation; the returned operation ID then owns all further progress and result tracking.

## Definition of conformance

A module is conformant only when:

- its manifest and referenced schemas validate;
- its required host protocol range is compatible;
- declared capabilities match observed service usage;
- no credential or undeclared browser-global fallback remains outside an explicitly named legacy adapter;
- lifecycle cleanup passes repeated mount/unmount tests;
- offline and update behavior matches the manifest;
- the produced artifact identity and integrity match its registry record.
