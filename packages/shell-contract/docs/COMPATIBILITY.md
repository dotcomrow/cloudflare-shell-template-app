# Compatibility policy

## Protocol negotiation

The host exposes its protocol version through `ShellRuntimeV1.contract.version`. A module manifest declares:

- `minimum`: oldest protocol it supports.
- `maximumExclusive`: optional first unsupported protocol version.

The host validates that range before downloading or mounting the module. Required unavailable capabilities prevent mounting; optional unavailable capabilities must produce a documented degraded mode.

## Semantic versioning

- Patch: documentation, validation, or type corrections that do not alter valid runtime behavior.
- Minor: additive services, optional fields, capabilities, event versions, or helpers.
- Major: removed/renamed fields, changed behavior, narrower accepted values, or incompatible lifecycle/security semantics.

Commands and events have their own semantic versions. Changing an existing payload incompatibly requires a new major event/command version.

Durable operation types also have independent semantic versions. A worker may support multiple versions concurrently; incompatible request, progress, or result changes require a new major operation version.

Protocol 1.4 adds the optional `toasts` capability. Modules that require shell-owned transient feedback should declare a minimum of `1.4.0`; modules that can render without it may declare it as optional and gate service use on the capability grant.

Protocol 1.5 extends the existing `operations` capability with additive resource/workflow metadata, paginated restoration, and filtered multi-operation observation. Modules that call `listPage()` or `watch()` should declare a minimum of `1.5.0`. Existing 1.3 operation methods and manifests remain valid.

Protocol 1.6 adds normalized foreground notification delivery, native-click interaction subscriptions, portable declarative URLs/actions, notification presentation capabilities, and optional toast imagery. Modules using these fields or methods should declare a minimum of `1.6.0`. Existing notification registration and toast calls remain valid.

Protocol 1.7 adds the `preferences` capability. It exposes shell-owned durable preferences keyed only by the authenticated provider-prefixed `suncoast_identity_id`; modules cannot select a user ID or access raw credentials. Modules using `runtime.services.preferences` should declare a minimum of `1.7.0`.

Protocol 1.8 extends the shell-owned `notifications` capability with generic email enrollment and reversible routine-notification preferences. It exposes the browser-linked email and validation state without exposing browser ownership proofs. Modules using `notifications.enroll` or `notifications.setRoutineNotificationsEnabled` should declare a minimum of `1.8.0`.

## Enforcement rollout

New rules begin in audit mode. Hosts record warnings but continue through an explicit legacy adapter. Enforcement starts only after current manifests pass conformance tests and production telemetry shows no legacy dependency. Removal of an adapter requires a separate major-version decision.
