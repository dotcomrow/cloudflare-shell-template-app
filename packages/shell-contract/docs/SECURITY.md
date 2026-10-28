# Security model

## Trust boundaries

An inline MFE executes in the shell's JavaScript realm and is trusted first-party code. Capability declarations document and constrain host services but cannot prevent inline code from reading the DOM or calling browser APIs. Partner or untrusted modules must use `iframe` or `worker` execution on an isolated origin with a structured-clone-safe message bridge.

## Credentials

The public runtime never exposes access, ID, refresh, exchanged, or service tokens. Modules use named HTTP, GraphQL, and realtime targets; the shell attaches or exchanges credentials according to host policy. Identity snapshots contain only identity and authorization facts.

Credential exchange and caching belong to the host implementation. Derived credentials must be scoped to the named target and current login token, bounded by the exchanged token or response expiry, and purged when authentication changes. A module may use a temporary legacy path only when the host reports that the capability, named target, or credential policy is unavailable before sending the target request. It must not replay authentication, authorization, exchange-service, or target-service failures through a second credential path.

Authentication and authorization are different checks. A module must request an authorization decision for protected work, and the backend remains authoritative.

Authorization actions use normalized, case-insensitive names. Hosts may match an action directly against a client-visible role or permission, match `<resource>:<action>` against a permission when `resource` is supplied, or accept the explicit `role:<name>` and `permission:<name>` forms. A positive browser decision only controls presentation and early failure; the target service must repeat the authorization check.

## Storage and caches

- `public` data may use an explicitly declared cache strategy.
- `private` data must vary by tenant/user/session as applicable and be purged on sign-out or identity change. A host must reject private persistence when no authenticated subject is available.
- `sensitive` data is network-only by default and may not be persisted merely because a response is cacheable at the HTTP layer.
- Cache tags are invalidation metadata, not authorization boundaries. Tag matching must remain inside the current app/site/channel/locale/module and tenant/user scope.
- Bounded cache policies use least-recently-used eviction within a namespace; eviction must never cross into another module or identity scope.
- Browser encryption does not protect data from same-origin script execution; it is not a substitute for avoiding persistence.

## Synchronization queues

- The shell persists only JSON operation payloads and execution descriptors. Access tokens, refresh tokens, cookies, API keys, and authorization headers are forbidden queue content.
- Every operation must match the module manifest's declared type, version, safety class, execution kind, named target, foreground rule, and confirmation rule before it is accepted.
- Idempotent writes require a stable idempotency key and a receiving API that enforces it. Destructive work is never replayed automatically and requires an explicit foreground confirmation at enqueue time.
- Queue records are scoped by application, site, release channel, module, and authenticated subject. Pending records from a previous identity are purged when the host identity changes.
- Background workers may replay only operations they can execute without exposing credentials to module code. Authenticated named-target requests resume in a controlled shell client when one is available.
- Servers remain authoritative for authorization and conflicts. A client-side `succeeded` receipt records transport completion; it does not weaken server validation or business invariants.

## Remote artifacts

Production manifests should identify immutable bundle URLs and SHA-384 integrity values. A publisher must compute integrity from the exact artifact, and a host must fail closed when required integrity or compatibility checks fail.

## Events and telemetry

Events, errors, and telemetry are data-exfiltration boundaries. Payload schemas should minimize personal data, and the shell must redact configured sensitive fields before buffering or sending telemetry.

Toast subject, body, and action labels are plain text and must never be interpreted as HTML or Markdown. They are visible screen content, so modules must not include credentials, secrets, tokens, or unnecessary personal data. Toast action availability is not authorization; protected work must still use shell and backend authorization controls.
