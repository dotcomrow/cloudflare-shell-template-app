# Guidance for application-building tools

Use this order when generating or modifying a shell-hosted application:

1. Read `catalog/contract.catalog.json` to discover services, failure behavior, schemas, and policy documents.
2. Select the smallest required capability set. Mark a capability `required` only when the module cannot render a useful degraded state without it.
3. Create a module manifest that passes `schemas/module-manifest.schema.json` and `validateModuleManifest`.
4. Define props, commands, responses, and events with separate versioned JSON Schemas. Do not use prose as the only payload contract.
5. Use `ShellRuntimeV1.services`; do not discover `window` globals, read shell token storage, register another root service worker, or call an undeclared origin.
6. Give every asynchronous operation an `AbortSignal`, timeout, correlation ID, and explicit retry decision.
7. Classify data before storing or caching it. `sensitive` is network-only unless a reviewed contract revision states otherwise.
8. Classify every mutation as read, idempotent write, or destructive. Destructive work must be foreground-only and explicitly confirmed.
9. Implement unmount cleanup for listeners, subscriptions, polling, timers, observers, and transient DOM.
10. Test unavailable optional capabilities, authentication expiry, offline startup, reconnect, update-ready while dirty, quota errors, and version incompatibility.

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

## Definition of conformance

A module is conformant only when:

- its manifest and referenced schemas validate;
- its required host protocol range is compatible;
- declared capabilities match observed service usage;
- no credential or undeclared browser-global fallback remains outside an explicitly named legacy adapter;
- lifecycle cleanup passes repeated mount/unmount tests;
- offline and update behavior matches the manifest;
- the produced artifact identity and integrity match its registry record.
