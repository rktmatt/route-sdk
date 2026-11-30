# 009 — Execution inspector

Status: accepted · Date: 2026-11-26 · Updated: 2026-11-30 (review 8.7) · Plan: [003 Step 11](./003-remaining-work-plan.md#step-11--execution-inspector)

A local page for reading what a store recorded: a list of workflows, the timeline of each, what each audience sees of it, and the state the engine would resume from. 001 §14 requires that it runs locally against any `ExecutionStore`, with no hosted service.

## Decision gate

### 1. Listing workflows: an optional `list()` on the store

`ExecutionStore` had no way to enumerate workflows. Options were an optional method (contract stays 1), a required one (contract 2, every third-party store breaks), or an index the inspector keeps itself (misses anything written before it started, or by another process).

**Chosen: optional.**

```ts
interface WorkflowSummary {
  workflowId: string
  lastSeq: number
  createdAt: string  // ISO 8601: the first event
  updatedAt: string  // ISO 8601: the last event
}

interface ExecutionStore {
  // …contract 1, unchanged…
  list?(options?: { limit?: number; cursor?: string }): Promise<{ workflows: WorkflowSummary[]; cursor?: string }>
}
```

- Most recently updated first, then by id. `cursor` is opaque; when the result has one, there are more.
- `limit` defaults to 50, capped at 200.
- Only workflows with at least one event are listed.
- `store-memory` and `store-sql` implement it. `store-sql` adds schema migration 3, an `updated_at` column with an index.
- `@route-sdk/store-conformance` tests it when the store has it.
- Without it, the inspector opens a workflow by id.
- The summary holds no event data, so `list` needs no audience. It is still a system-level read: only trusted code calls it.

### 2. Replay from a checkpoint: a read-only rebuild

The inspector never runs app code. Re-running the recorded calls would run the app's handlers with the dev context, so a handler that writes to a real database would write again. `@route-sdk/test`'s `replay` does that, in tests, over a memory store.

What it does instead, at any event the reader picks:

- **Engine state at that seq.** The state the server's workflow engine folds from the events, as `system` reads them. `@route-sdk/server` exports that fold as `foldWorkflow`, so the inspector uses the engine's own code, not a copy.
- **What the agent sees at that seq.** `createWorkflowFold` over the agent projection: the same view `resume()` gives the agent.
- **The checkpoint.** The store's latest checkpoint, compared with a rebuild from the events up to its seq. A mismatch means the checkpoint and the history disagree, and the engine would resume from a wrong state.
- **Resuming from it.** The checkpoint's state with the events after it folded in, which is what the engine loads, compared with a full rebuild.

The store contract has `latest()` only, so the inspector can't pick an older checkpoint. It doesn't need to: the events are the source of truth.

### 3. Exposure: development only, loopback only

The inspector reads the `system` projection of every workflow, which holds every person's inputs except secrets.

- `@route-sdk/inspector` exports `createInspector({ store })`, a fetch handler with the page and a JSON API, and no framework.
- It answers only `GET`.
- It refuses when `NODE_ENV` is `production`.
- It refuses a `Host` header that isn't `localhost`, `127.0.0.1`, `[::1]` or a `.localhost` name, which stops DNS rebinding. When the mount passes the socket's remote address, a non-loopback address is refused too.
- Neither keeps out another machine once the dev server listens on the network: it sets `Host: localhost`, and behind `nuxt dev`'s proxy the address is the proxy's. So every request needs a token too (review 8.7): random per process unless given, in the link `inspector.entry` (`?token=`), which is traded for an `HttpOnly`, `SameSite=Strict` cookie scoped to the inspector's path. The Nuxt module keeps it in `.nuxt/route-sdk/inspector-token`, prints the link when the server listens, and frames it in the DevTools tab.
- The Nuxt module mounts it only under `nuxt dev`, at `<basePath>/inspector`, and adds a Nuxt DevTools tab that frames it. A production build doesn't contain it.
- Mounting it in production behind app authorization is not offered. That is the hosted inspector's job (001 §14), and it needs retention and access control first.

## The page

- Self-contained HTML, CSS and script, served by the handler. No build step, no CDN.
- It builds the page with `textContent` only: event data is never parsed as HTML.
- Light and dark themes follow the system.
- Left: the workflow list, newest first, with an id box for stores without `list`. Right: the selected workflow.
  - An audience switch (`system`, `user`, `agent`) re-reads the timeline as that audience.
  - Each event shows its seq, type, capability, actor and time. Redacted field names are shown as such.
  - Selecting an event shows its data and the rebuild at that seq.
  - "Follow" polls for new events every two seconds.

## API

All under the mount path, `GET` only, JSON:

| Path | Returns |
| --- | --- |
| `/` | The page. |
| `/api/workflows?cursor=` | `{ listing: true, workflows, cursor? }`, or `{ listing: false }` without `store.list`. |
| `/api/workflows/:id?audience=` | `{ workflowId, audience, events, checkpoint }`. `checkpoint` is the latest, or `null`. |
| `/api/workflows/:id/rebuild?seq=` | `{ seq, engine, agent, checkpoint, resume }`. See §2. |

## Not in this step

- Retention, deletion and search across workflows: the hosted inspector's.
- Live updates over SSE. Polling is enough on a local machine.
- Mounts for other frameworks. `createInspector` is a fetch handler, so Next, SvelteKit or Hono can mount it in a few lines. The docs show how.
