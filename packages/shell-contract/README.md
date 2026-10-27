# `@dotcomrow/shell-contract`

The Suncoast shell contract is the stable integration boundary shared by the PWA shell, Directus content/templates, and independently released micro-frontends.

The package contains:

- TypeScript interfaces for the host runtime, modules, content documents, templates, commands, events, errors, and every reusable shell service.
- JSON Schemas for data that crosses repository or runtime boundaries.
- Runtime validators for compatibility checks and safe failure before mounting.
- A machine-readable service catalog intended for code generators, conformance tools, and AI-assisted application development.
- Examples and explicit security, offline, compatibility, and migration guidance.

The package defines behavior; it does not implement browser storage, authentication, caching, synchronization, or service workers. Those implementations remain shell-owned.

## Install

GitHub Packages requires the package scope to be mapped to its registry:

```ini
@dotcomrow:registry=https://npm.pkg.github.com
```

Then install a pinned compatible version:

```bash
npm install @dotcomrow/shell-contract@0.4.0
```

GitHub Packages requires authenticated package reads even when the package visibility is public. Consumers need a GitHub token with `read:packages`; never commit that token to `.npmrc` or source control.

## Use from an MFE

```ts
import type {
  JsonObject,
  ModuleDefinitionV1,
  ModuleInstance,
} from "@dotcomrow/shell-contract";

type Props = JsonObject;

export const moduleDefinition: ModuleDefinitionV1<Props> = {
  manifest,
  create({ runtime, props }): ModuleInstance<Props> {
    let host: HTMLElement | null = null;
    return {
      mount({ element }) {
        host = element;
        const heading = typeof props.heading === "string" ? props.heading : "Application";
        runtime.services.navigation.setTitle(heading);
      },
      unmount() {
        if (host) host.replaceChildren();
        host = null;
      },
    };
  },
};
```

See [the complete example](./examples/module.ts) and the JSON Schemas under `schemas/`.

## Versioning

The npm package version and protocol version are distinct:

- Package version tracks releases of types, validators, schemas, and documentation.
- `SUNCOAST_SHELL_CONTRACT_VERSION` identifies the runtime protocol implemented by a host.
- Each manifest declares a minimum and optional exclusive maximum protocol version.
- Breaking runtime behavior requires a new protocol major version and a package major release.

See [compatibility rules](./docs/COMPATIBILITY.md).

## Durable synchronization

Contract 1.1 adds a complete, observable synchronization queue boundary:

- Every queued operation declares a stable type and version, serializable HTTP or GraphQL execution descriptor, safety classification, conflict policy, replay timing, and retry policy.
- Modules must declare every allowed operation type and named execution target in the `sync` capability configuration. The host rejects undeclared work or target substitution.
- Idempotent writes require an idempotency key. Credential-bearing headers are never valid persisted input.
- Receipts expose operation policy, ownership scope, attempts, retry timing, terminal results, and stable contract errors.
- Destructive work always requires a visible foreground, `enqueue(..., { confirmed: true })`, and confirmation in the application UI; it is never selected by automatic background replay.
- Hosts reacquire credentials when executing named targets. Tokens are not part of operation payloads or receipts.

See [offline and synchronization rules](./docs/OFFLINE.md) for the host and module requirements.

## Durable server operations

Contract 1.3 separates browser synchronization from backend work that may remain queued after acceptance. `OperationService` lets modules submit, restore, list, cancel, retry, and observe manifest-declared durable operations without learning Kafka topics, credentials, consumer groups, or physical worker locations.

Operation declarations include versioned request/result/progress schemas, handler identity, safety and idempotency rules, offline eligibility, priority limits, payload/result limits, queue and execution deadlines, attempts, foreground requirements, and confirmation requirements. See [durable server operations](./docs/OPERATIONS.md) and [the TypeScript example](./examples/operations.ts).

## Policy-controlled caching

Contract 1.2 completes the reusable cache boundary:

- Public entries are scoped by application, site, release channel, locale, and module.
- Private entries add tenant, authenticated-user, and session scope and must be purged when identity changes.
- Sensitive values remain network-only and must be rejected by persistent cache implementations.
- Policies declare freshness, stale-while-revalidate windows, bounded entry counts, variation dimensions, and invalidation tags. This host applies a 250-entry default when omitted and caps its effective per-namespace limit at 1,000.
- `invalidate` supports exact keys, tags, whole namespaces, or an intersection of key and tags.
- Hosts may scope more narrowly than a module requests, but never less narrowly than the classification requires.

## Build and test

```bash
npm ci
npm run check
```

`npm run check` type-checks, builds declarations and JavaScript, validates every JSON artifact, runs runtime-validator tests, and verifies the publish tarball contents.

## Publishing

Create a tag that exactly matches the package version:

```text
shell-contract-v0.4.0
```

The `Shell Contract` GitHub Actions workflow validates the package on pull requests and pushes, then publishes matching tags to GitHub Packages using the repository's built-in `GITHUB_TOKEN`.

Publishing the package does not update the shell, an MFE, Directus, the module registry, or any live site. Those remain separate release steps.
