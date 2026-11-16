# Realtime data

Use realtime delivery for ongoing state, status, progress, and messages. Keep
queries and mutations for authoritative snapshots and commands.

## Required lifecycle

1. Read one authoritative snapshot through the named GraphQL service.
2. Open a manifest-allowlisted subscription through `runtime.services.realtime`.
3. Apply only newer revisions and update only the owning state region.
4. On reconnect, query a fresh snapshot before trusting later deltas.
5. Use bounded polling only while the subscription is unavailable, and stop it
   immediately when the socket is open again.
6. Close view-scoped subscriptions when the view is inactive. Runtime-scoped
   subscriptions must use the runtime abort signal.

The shell owns the access token, token exchange, WebSocket URL,
`graphql-transport-ws` protocol, keepalive response, reconnect backoff, quotas,
and lifecycle cleanup. An MFE must not open its own credential-bearing socket.

## Shared connection architecture

The intended steady state is at most two shared `platform-graphql` WebSocket
connections per page and endpoint:

1. A shell-only browser-subscription lane for resolve, upsert, reconcile, and
   keep-alive operations that require server-held browser ownership proof.
2. One general lane that multiplexes every MFE/runtime GraphQL query, mutation,
   durable-operation watch, and realtime subscription.

MFE code must use `runtime.services.graphql.execute(...)` for GraphQL
request/response work and `runtime.services.realtime.subscribe(...)` for ongoing
updates. Do not instantiate `WebSocket`, create an application-owned GraphQL
client, or fetch `/graphql` directly. `graphql.execute(...)` defaults to the
shared WebSocket; select `transport: "http"` only for a declared target that does
not support GraphQL WebSockets, not as the normal `platform-graphql` path.

The separate browser lane prevents ownership-proof context refreshes from
interrupting application operations. The pooled general lane prevents
per-module socket fan-out. The shell owns heartbeat detection, bounded reconnect
backoff, credential-rotation reconnects, safe operation replay, limits, and
cleanup. A module must still refresh its authoritative snapshot after the
realtime state returns to `open`.

During validation, count active connections rather than historical rows retained
by browser developer tools. Multiple MFE operations must remain multiplexed on
the general lane, the browser-subscription operations must remain on their
dedicated lane, and a forced close or credential refresh must recover without
sustained growth beyond the two intended active connections.

## Manifest authorization

A GraphQL subscription declares its named target, `graphql-ws` transport, and
allowed operation names in the realtime capability. The request must use the
same value for `channel` and `operationName`; undeclared operations are rejected
before a connection is opened. Server-side GraphQL permissions remain the
authoritative row and field security boundary.

```json
{
  "name": "realtime",
  "level": "required",
  "configuration": {
    "subscriptions": [
      {
        "target": "platform-graphql",
        "transport": "graphql-ws",
        "channels": ["WatchApplicationStatus"],
        "endpointPath": "/graphql"
      }
    ],
    "maxSubscriptions": 2,
    "credentialOwner": "shell"
  }
}
```

```ts
const initial = await runtime.services.graphql.execute({
  target: "platform-graphql",
  operationName: "GetApplicationStatus",
  document: GET_APPLICATION_STATUS,
  variables: { id: applicationId },
});

const subscription = await runtime.services.realtime.subscribe({
  target: "platform-graphql",
  transport: "graphql-ws",
  channel: "WatchApplicationStatus",
  operationName: "WatchApplicationStatus",
  document: WATCH_APPLICATION_STATUS,
  variables: { id: applicationId },
  onData: applyNewerApplicationRevision,
  onStateChange(state) {
    if (state === "open") void reconcileAuthoritativeSnapshot();
  },
  options: { signal: runtime.signal },
});
```

## What does not become a subscription

- User-submitted commands remain mutations or durable operations.
- Search, pagination, and explicitly opened detail remain queries.
- A subscription is not a durable event log and is not the source of truth.
- High-frequency sources must coalesce or rate-limit updates before publishing;
  moving an unbounded stream to WebSocket does not make it inexpensive.

