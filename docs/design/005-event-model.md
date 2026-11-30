# 005 — Event model and `ExecutionStore`

Status: accepted · Date: 2026-11-25 · Updated: 2026-11-30 (shapes match core; contract 2, review 7.1, 7.2, 7.7) · Plan: [003 Step 4](./003-remaining-work-plan.md#step-4--event-model-and-executionstore-interface)

## Decision gate: what UI SDK already covers

Read in `@ui-sdk/core@0.1.0-beta.16` (`docs/agents.md`).

**History and Undo** (`createHistory`, `undoSource`, `stageChanges`, `describeEntry`, all marked experimental):

- They record changes to **component values** (`value`, `checked`, `pressed`) on **one page**, each with its `source` (`agent`, `keyboard`, `programmatic`, …).
- You can step through the changes, undo everything one source did, or stage a suggestion and revert it.
- Values are restored through the agent bridge, so current permissions apply. Redacted fields can't be restored.
- What the docs say it does not do: it "doesn't undo a network request, recreate a removed component or reverse an action such as saving a form". It lives in memory in the page.

**Run the Model on Your Server**: the model runs on the server with the AI SDK, and the `snapshot`, `act` and `query` tools run in the browser. It is about where the model runs, not about recording anything.

**Consequences for Route SDK:**

1. The execution store records **capability calls and handoffs**, which the server sees. It never records field-level UI changes. Those belong to UI SDK's history, in the page. The two meet at one point: a form's save is a capability call.
2. Route SDK never builds UI undo. "Undo the agent's edits before I save" means `history.undoSource("agent")`. The docs should point there and not reinvent it.
3. `source` in UI SDK and `actor` in Route SDK name the same idea at two layers. The client already turns a UI `source` of `"agent"` into `route-actor: agent` (`useCapability`). The stored `actor.kind` comes from that header, which Step 9's grants will make trustworthy.
4. A model running on the server can read the **agent projection** of a workflow. That is the history it is allowed to see. Nothing more is needed here.

## Naming

001 §7 calls the stored event `RouteEvent`, but `@route-sdk/client` already exports a `RouteEvent`: the page-local events of Phase 1, which Step 7 replaces. The stored type is therefore **`ExecutionEvent`**.

## Shapes (in `@route-sdk/core`)

```ts
interface ExecutionEvent {
  id: string                 // assigned by the store
  workflowId: string
  seq: number                // assigned by the store: 1, 2, 3 … per workflow, no gaps
  at: string                 // ISO 8601, assigned by the store
  actor: { kind: "user" | "agent" | "system"; id?: string; onBehalfOf?: string }  // an agent: id is its grant, onBehalfOf the user (008)
  type: "workflow.started" | "action.requested" | "action.completed" | "action.failed"
      | "handoff.opened" | "handoff.completed" | "workflow.completed" | "workflow.failed"
  capability?: string
  data?: { input?: Record<string, unknown>; output?: unknown; error?: { code: string; message: string }; reason?: string }
  /** Input fields removed as secret. The names are public (they are in the manifest), the values never stored. */
  redacted?: string[]
  /** What of the output was removed as `outputPolicy.secret`: `true` for all of it, or its top-level keys. */
  redactedOutput?: true | string[]
  idempotencyKey?: string
  /** Agent visibility at the time of writing, used by projections. Stripped from what readers receive. */
  policy: { input: Record<string, AgentVisibility>; inputDefault: AgentVisibility; output: AgentVisibility }
}
```

- **Redaction is in core, and the type system enforces it.** `createEvent(capability, draft)` is the only way to build a `PendingEvent`, the branded type that `ExecutionStore.append` accepts. It drops `secret: true` input fields and records their names in `redacted`. It also takes a snapshot of the visibility policy. A store can't receive an event that skipped this step, unless someone forces it with a cast.
- **A value that looks like a credential warns, outside production.** Before storing, `createEvent` looks through the input and output it keeps, skipping fields marked `secret: false`, which someone reviewed. A string shaped like a known kind of key or token logs a warning, once per capability and path, naming the fix (`secret: true`, or `outputPolicy.secret`). It never prints the value, and it stores the event anyway.
- **The policy travels with the event.** A projection needs the policy that applied when the event was written. If stores had to look capabilities up, they would need the capability registry, and a later policy change would rewrite old history. A snapshot avoids both.
- **Projections are core functions**: `project(event, audience)`. Since contract 2, stores return raw events and Route SDK projects them, through `readProjected` and `subscribeProjected`: an adapter that forgot to project would leak (review 7.1). Contract 1 made each store call `project` itself.
  - `user` and `system` see everything stored. Secrets were never stored.
  - `agent` sees, per input field, the field's `visibility.agent`, defaulting to `"status"`. For output, it sees the capability's `outputPolicy.visibility.agent`, defaulting to `"status"` for a `user`-owned or `confirm` action and `"full"` otherwise. `outputPolicy.secret` is removed before persistence and recorded in `redactedOutput`. Errors and reasons are always visible: they are what the caller was already told.
  - `"status"` removes the value, `"full"` keeps it, and `"summary"` replaces it with its type and size, never its content:
    - a string becomes `{ type: "string", length }`;
    - an array becomes `{ type: "array", length }`;
    - an object becomes `{ type: "object", keys }`;
    - a number, boolean or null becomes `{ type }`.
  - A data part that ends up empty is left out.

## `ExecutionStore` (public, versioned contract)

```ts
interface ExecutionStore {
  readonly contract: 2
  /** Only on stores that never hold real people's history, such as store-memory. @route-sdk/test simulates a person only over one. */
  readonly simulation?: boolean
  append(workflowId: string, events: PendingEvent[]): Promise<ExecutionEvent[]>
  read(workflowId: string, options?: { after?: number }): AsyncIterable<ExecutionEvent>   // raw: Route SDK projects
  checkpoint(workflowId: string, checkpoint: { seq: number; state: unknown }): Promise<void>
  latest(workflowId: string): Promise<Checkpoint | null>
  subscribe(workflowId: string, options: { after?: number }, listener: (event: ExecutionEvent) => void, onError?: (error: unknown) => void): () => void
  /** Optional: a lock every server instance shares, that ends with its holder (review 7.2). */
  exclusive?<T>(workflowId: string, run: () => Promise<T>): Promise<T>
  /** Optional, for trusted tooling such as the inspector (009): workflows, most recently updated first. */
  list?(options?: ListOptions): Promise<WorkflowPage>
}
```

Rules every adapter follows, which Step 5's suite tests:

- `append` is atomic per call. It assigns `id`, `at` and the next `seq` values, in order, with no gaps. It returns the stored events.
- An event whose `idempotencyKey` already exists in that workflow is not appended again. `append` returns the existing event in its place.
- `read` yields events in `seq` order, after `after` when that is given, as stored.
- `subscribe` delivers each event appended after the call, as stored, in order. When delivery stops for good, it calls `onError`. With `after`, it first replays the stored events after that `seq`, so a client that resumes misses nothing. The returned function stops delivery.
- `checkpoint` stores `state` as of `seq`. `latest` returns the checkpoint with the highest `seq`. Resuming means taking `latest`, then reading `after: checkpoint.seq`.
- `simulation`, `list` and `exclusive` are optional.
- `contract` is the version of this interface. Any breaking change increments it, and core checks the number when a store is passed in.

001 §7 sketched `append(events)`. It became `append(workflowId, events)`, so that a batch can't span two workflows and stays atomic.

## Not in this step

- A store implementation (`store-memory` comes in Step 5), and server wiring (Step 5).
- Workflows, `resume()` and the SSE stream of a workflow's events (Steps 6 and 7).
- Retention and deletion. They are needed before production, and are listed as open in 001 §14.
