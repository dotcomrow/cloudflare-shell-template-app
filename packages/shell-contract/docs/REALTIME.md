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

