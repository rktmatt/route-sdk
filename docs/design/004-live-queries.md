# 004 — Live queries and the SSE channel

Status: accepted · Date: 2026-11-25 · Updated: 2026-11-30 (review 4.9, 4.10, 4.20–4.23, 5.11) · Plan: [003 Step 3](./003-remaining-work-plan.md#step-3--live-queries)

## Decision gate

> Is the transport the same SSE channel as workflows (Step 6), or a separate one per query?

**One generic SSE layer in `@route-sdk/server`, one stream per subscription.** Live queries use it now. Workflow event streams (Step 6) reuse it. The maintainer chose this option, which 003 recommended.

"Same channel" means same plumbing, not one multiplexed connection per page. A multiplexed connection would need its own subscribe and unsubscribe protocol over a second request, because SSE only flows one way. With HTTP/2, separate streams cost little, so the simpler shape wins. If browsers on HTTP/1.1 reach the six-connection limit, multiplexing can be added later behind the same client API.

## Shape

### Server plumbing (generic, reused by Step 6)

- `sseStream(start)` returns a `text/event-stream` `Response`. `start({ send, close, signal })` may return a cleanup function. The stream sends a comment heartbeat every 15 s and runs cleanup once, when the client goes away or the server closes the stream.
  - Events carry no `id:` line. A stream that resumes uses its own cursor, as the workflow stream does with `after` (review 4.21).
  - Past `maxBufferedBytes` (1 MB) queued for a client that stopped reading, the stream ends, so the server can't queue without bound (review 4.22).
  - A `start` that throws is logged, and ends the stream (review 4.23).
- `EventBus` is an interface with `publish(event)` and `subscribe(listener) => unsubscribe`. `createMemoryEventBus()` is the default and works in one process. A deployment with several instances passes its own bus: `@route-sdk/store-sql` ships `createPostgresEventBus(sql)` over `LISTEN`/`NOTIFY` (review 7.3); Redis or another would do too. The server publishes `{ type: "action.completed", capability, userId? }` after each successful `/act`.

### Live queries

- `defineQuery({ live: true, invalidatedBy: ["account.update-profile"] })`. `invalidatedBy` lists action ids, each re-running the query for the same user's subscribers, or `{ capability, scope: "all" }` for everyone. The manifest entry lists the ids, next to `live`.
- `POST {base}/live/{capability}` with `{ input }` as the body (`QUERY` too), with the `route-actor` header and a same-origin request, as for `/query`. It was `GET ?input=` until review log 4.10: an input in the URL ends up in proxy and access logs.
- At open: the same checks as `POST /query`, which are capability exists, is `live`, permission, ownership and input validation. A failure answers with a plain JSON `ActResponse` and its HTTP status (403, 202, 422, …), not a stream.
- The stream sends `event: result` with `{ status: "ok", output }` first, then again after each `action.completed` whose capability the query lists in `invalidatedBy`.
- **Permission is checked again on every push.** The context is resolved again from the original request, because its cookies may now point to a signed-out session. Then `authorize` runs again, and for an agent the grant is checked again (008). A refusal sends `event: error`, such as `{ status: "error", error: { code: "forbidden" } }` or a grant code, and closes the stream. A grant revoked through the server closes its streams at once, through a `grant.revoked` event on the bus (review 4.20).
- A handler error (`RouteError` or an unexpected one) sends `event: error` and keeps the stream open: the next invalidation may succeed.
- Re-runs are serialized per stream. Invalidations that arrive during a run collapse into one more run.
- Invalidation is filtered by user (review log 4.9): an id re-runs the streams whose subscriber is the user whose action completed. `{ capability, scope: "all" }` re-runs every stream, for data that users share. Each stream runs as its own principal either way.

### Client

- `runtime.live(capability, input, { actor })` and `agent.query({ capability, input, live: true })` return a `LiveQuery`. A `LiveQuery` is an `AsyncIterable<ActResponse>` with `close()`.
- The client uses `fetch` with a streaming body, not `EventSource`. `EventSource` can't send the actor header or take an `AbortSignal`.
- A non-stream answer at open (403, 202, 422) is yielded once, then the iterator ends. A first request that never reaches the server yields `network_error`, then ends.
- Once open, it reconnects after a dropped connection or a close without an error, such as a deploy: 1 s, doubling up to 30 s, with the runtime's `reconnectDelay` to change it. It yields nothing meanwhile, so the last result stands. An error the server closes the stream with, or a refusal when reopening, ends it; a `5xx` while reopening is retried (review 5.11).
- `useCapability(id, "query", { live: true, input })` keeps `result` up to date. It subscribes on mount, subscribes again when `input` changes, and closes on unmount.

## Not in this step

- Reconnection with `Last-Event-ID`. Pushes are snapshots, not deltas, so reconnecting opens a new subscription, whose first result replaces the last.
- Invalidation by input, and `invalidatedBy` globs. Invalidation by user is done (review 4.9).
- WebMCP: live queries are not exposed as tools. A tool call returns once.
