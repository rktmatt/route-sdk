# 003 — Remaining work plan

Status: plan · Date: 2026-11-25

This plan lists everything left in 001 and 002 as steps to run one after another. The Phase 1 cut of 001 (§13) is done. Each step names its scope, what must exist when it is done, and the decisions to settle before it starts.

## Ground rules

- Run the steps in order. A step starts only when the previous one passes `pnpm build && pnpm typecheck && pnpm test`.
- One branch per step (`feat/<step-slug>`), one commit per task within it, Conventional Commits. Do not push without asking.
- `core` and `server` never import `@ui-sdk/*`. Only `client` may.
- A capability stays closed by default: owner `user`, agent visibility `status`.
- When a step changes public behavior, update in the same step: `README.md`, `apps/docs/content/docs/**`, `skills/route-sdk/SKILL.md` and the roadmap page (`apps/docs/content/docs/4.project/2.roadmap.md`).
- **Decision gates** are questions to settle with the maintainer before the step starts. Write the answer into the step's design note (a new `docs/design/00N-*.md`, or a section in an existing one).

---

## Phase 2 — Bridge

### Step 1 — WebMCP integration

Follow [002 Part B](./002-webmcp.md#part-b--implementation-plan) top to bottom: tasks B.1 to B.6, on branch `feat/webmcp`.

Done when the "Done means" list in 002 §B.7 holds:

- The manifest is `route-sdk/2`, with `inputSchema`, `annotations` and `title`.
- `call` and `act` take an abort `signal`, and `act` supports `open: "deferred"`.
- `packages/client/src/webmcp.ts` registers one tool per available capability, plus `route_open` and UI SDK's tools.
- `webmcp` is an option in the Nuxt module and is on in the example app.
- The docs, the skill and 001 (§4, §5, open questions) are updated.

### Step 2 — Modal surface in the example app

The client already supports `modal` openers. Nothing shows one working end to end.

1. In `examples/nuxt-account`, register a `password-form` modal opener with Nuxt UI's `useOverlay`, as in 001 §3. Keep the page surface as a fallback.
2. `agent.open("account.change-password")` from any page opens the modal without navigating, and returns the snapshot scoped to the surface.
3. Handoff drafts pre-fill the modal form as they do the page form.
4. Tests: an opener that resolves once mounted, the fallback to `href` when no opener is registered, and the snapshot scoped to the surface.
5. Docs: a modal example in the surfaces concept page.

### Step 3 — Live queries

`defineQuery({ live: true })` is only a flag today.

Decision gate: is the transport the same SSE channel as workflows (Step 6), or a separate one per query? Recommended: build Step 6's SSE plumbing in a generic form here, and reuse it for workflows.

1. Server: `GET /_route/live/:capability?input=…` streams query results over SSE. It sends the first result, then sends again after any `action.completed` whose capability the query declares in a new `invalidatedBy: string[]` field.
2. Client: `agent.query({ capability, live: true })` returns an async iterator or a subscription, and `useCapability` gains a reactive live mode.
3. Permission is checked when the stream opens, and again on each push.
4. Tests: initial value, push after a mutation, stream closed on logout or 403.

Close Phase 2 on the roadmap page.

---

## Phase 3 — Collaboration

### Step 4 — Event model and `ExecutionStore` interface

Decision gate: read UI SDK's "History and Undo" and "Run the Model on Your Server" docs first (an open question in 001). Note what they already cover, so the event model does not duplicate it.

1. In `core`: the `RouteEvent` type (001 §7), `Checkpoint`, and the `ExecutionStore` interface (`append`, `read`, `checkpoint`, `latest`, `subscribe`). Document it as a public, versioned contract (001 §14).
2. In `core`, the redaction step: remove `secret: true` fields from event data **before** `append`. It is a core function that the server always calls, never left to a store.
3. In `core`, the read-time projections: apply `visibility.agent` (`status`, `summary`, `full`) for each audience.
4. Tests: a secret never reaches `append`, and each projection returns the expected shape.

### Step 5 — `store-memory` and the conformance suite

1. New package `@route-sdk/store-conformance`: a test suite that any adapter runs against itself (ordering, `seq` gaps, projection, checkpoint plus replay, subscribe and unsubscribe, idempotency keys).
2. New package `@route-sdk/store-memory`, which passes the suite.
3. The server takes an optional `store` option. When set, `/_route/act` appends `action.requested`, `action.completed` and `action.failed` events.

### Step 6 — Workflows and handoffs on the server

1. `defineWorkflow()` in `core`: composes queries, actions and `handoff()`, and is resumable from its last checkpoint. `handoff()` can only be called inside a workflow.
2. A handed-off `act` creates a workflow. The `202` response gains `workflowId`. Events: `action.requested` (agent), `handoff.opened` (user), then `handoff.completed` once the user's call succeeds.
3. `GET /_route/workflows/:id/events`: SSE stream of the projection for the caller's audience (reuse Step 3's plumbing).
4. A workflow needs a store. Without one, handoffs behave as they do today, with no `workflowId`.
5. Tests: the compromised-password scenario from 001 §12, run end to end against `store-memory`.

### Step 7 — `resume()` and client subscriptions

Decision gate: multi-tab. Which tab receives `open()` when a workflow is shared (an open question in 001)? Recommended: the tab that last had focus, through a `BroadcastChannel` election.

1. Client: `agent.resume({ workflowId })` = latest checkpoint plus replay of the events after it. It works after a reload or on another device.
2. The bridge subscribes to workflow SSE and emits `handoff.completed` and `action.completed` with the agent projection. These replace the page-local events that 001 §5 calls a preview.
3. UI primitives update from events through UI SDK's controlled state.
4. Example: the agent resumes after the user changes their password, and suggests the next capability.

### Step 8 — `store-sql` (Postgres)

1. New package `@route-sdk/store-sql`: Postgres through a thin query layer, with migrations.
2. It passes `store-conformance`. CI runs it against a Postgres service container.
3. SQLite comes later and is not part of this step.

Status, 2026-11-26: done. postgres.js 4 (peer dependency), versioned migrations under an advisory lock, `LISTEN/NOTIFY` for `subscribe`. Without `ROUTE_SDK_POSTGRES_URL` its tests are skipped locally; CI always sets it.

### Step 9 — Delegation grants

Decision gate: grant UX. How does a user approve an agent once without a prompt on every capability (an open question in 001)? Settle scopes (capability ids and globs), expiry defaults, and the approval surface.

1. Server: mint a grant after the user approves it on a `data-agent-confirm` surface that the agent cannot drive. The grant is scoped, expires, and is bound to the session.
2. Bridge calls send `Route-Grant`. The server evaluates permission as grant ∩ user permissions.
3. `Route-Actor: user` without a matching user interaction no longer skips a handoff. Update the "self-declared actor" caveat in 001 §6 and the security docs.
4. Revocation endpoint, and a list of active grants for the user.
5. Tests: no grant means a refusal, a capability outside the scope is refused, an expired grant is refused.

Close Phase 3 on the roadmap page.

Status, 2026-11-26: done, see [008](./008-delegation-grants.md). Tickets apply whenever grants are on, not only once a session holds a grant. Grants are opt-in per app, through `grants` or `server/route-grants.ts`. Once they are on, agent calls without a grant are refused. The Nuxt example turns them on.

---

## Phase 4 — Dev environment

### Step 10 — `@route-sdk/test`

1. `defineTest(name, fn)` with `agent`, `user` and `store` fixtures, as in 001 §10.
2. `simulateUser()` throws unless the store is `store-memory` (or marked `simulation: true`) **and** `NODE_ENV !== "production"`.
3. Privacy matchers: `toContainValue` and `toContainEvent` on store projections.
4. Replay: run a recorded workflow again from its events.
5. Port the example app's scenario tests to it.

Status, 2026-11-26: done on `feat/test`. `createRouteTest(options)` returns the `defineTest` of 001 §10, a vitest `test` with `agent`, `user`, `store`, `replay` and `harness` fixtures; `createRouteHarness` is the same without vitest. Stores mark themselves `simulation: true` (store-memory does). The matchers search each event's `data` only. Replay re-makes the calls the agent and the person made, not a workflow's own steps, and needs the secrets the recording left out. The example's ported scenarios are the live demo's, at the server: its component tests already covered the UI and stay as they are.

### Step 11 — Execution inspector

Status, 2026-11-26: done on `feat/inspector`, see [009](./009-inspector.md). `ExecutionStore.list()` is optional (contract 1 stands); store-memory and store-sql implement it. "Replay from a checkpoint" is a read-only rebuild with the server's exported `foldWorkflow`, checked against the latest checkpoint: the inspector never runs app code. Loopback and `nuxt dev` only, with a Nuxt DevTools tab.

1. A local inspector that runs against any `ExecutionStore`: a workflow list, a timeline per workflow, projections per audience, and replay from a checkpoint.
2. Mounted in dev by the Nuxt module (a Nuxt DevTools tab, if that fits).
3. It never needs a hosted service (001 §14).

---

## Phase 5 — Ecosystem

### Step 12 — `@route-sdk/cli`

Status, 2026-11-26: done on `feat/cli`, see [010](./010-cli.md). `draft: true` is a core field the server skips. `discover` parses Nuxt, Next, SvelteKit and `"use server"` files with oxc-parser. `validate` and `inspect` load capabilities with jiti. CI runs `pnpm validate:capabilities` (`--strict`) on the example apps.

1. `route-sdk discover`: scan route handlers and server functions, and write **draft** capabilities (`draft: true`, closed by default).
2. `route-sdk validate`: fail when a capability lacks `permission`, or when an input field named like a secret (`password`, `token`, `otp`, `card`, …) lacks `secret: true`. Wire it into CI.
3. `route-sdk inspect`: print the manifest and the discovery result for a principal.
4. Generated drafts are not exported until `draft: true` is removed.

### Step 13 — Framework adapters

Status, 2026-11-26: done. The Hono mount (`@route-sdk/hono`) and live mode for `useCapability` in React, Svelte and Solid (`watchCapability` in `@route-sdk/web`), on `feat/frameworks-parity`, closed the gaps below. Earlier, on `feat/frameworks`, merged with Steps 1–7: Server mounts: Next (route handlers and proxy) and SvelteKit (`handle`). Clients: React, Svelte, Solid and a `<route-surface>` web component, each with an example app. `useCapability`'s live mode existed only in `@route-sdk/vue`. Workflows, resume and multi-tab live in `@route-sdk/client`, so every adapter has them.

One sub-step each, smallest first:

1. Server mounts: Hono, then Next (route handler), then SvelteKit. Each is a thin wrapper around the fetch handler.
2. Client: React, then Svelte, then Solid, each mirroring `@route-sdk/vue` (`useSurface`, `useCapability`, `useHandoffDraft`).

### Step 14 — Integrations

1. TanStack Query and SWR helper (~20 lines): invalidate query keys on `action.completed`. **Done:** `invalidateOnAction` and `routeQueryKey` in `@route-sdk/client`.
2. Optional MCP adapter, for out-of-page agents that hold a delegation grant. **Done:** `@route-sdk/mcp` and user-bound grants ([011](./011-mcp-adapter.md)).

Status, 2026-11-26: done, on `feat/data-helpers`.

## Phase 6 — Building with agents

### Step 15 — Building with agents

Help coding agents build correct behavior, as UI SDK does, and check what they built ([012](./012-building-with-agents.md)). After the guided review.

1. `useCapabilityForm` (and its equivalent in each adapter): one call that wires `source`, agent-change refusal, secret and confirm markers from the manifest.
2. `check-surfaces` in `@route-sdk/test` and the CLI: the simulated agent tries every user-owned or `confirm` surface and must get a handoff.
3. Docs shipped in each adapter package (`docs/llms.txt`), generated from the docs site, and a copy-into-your-agent quick start.
4. A `route-sdk-build` skill.
5. Dev warnings that name the fix, added alongside each layer.

---

## Deferred (not scheduled)

From 002 §A.6:

- `outputSchema` per capability.
- Tagging `agent.called` events with `via: "webmcp"`.
- Proposing the manifest to the WebMCP Community Group.
- Handling large catalogs over WebMCP (section scoping, `route_discover`/`route_call`, an opt-out flag).
- Having the skill call `document.modelContext` directly once WebMCP is stable.

From 001 §5: isolating handoff surfaces in a separate origin.

From review 0.6: encrypting secret outputs (a key only the app holds) instead of removing them, so a workflow step could return a secret and still resume. Today such a step is refused.

From 001 §4: serving several versions of one capability during a deprecation window, with callers pinning a version. Today the server runs the highest version only.
