# 001 — Architecture decisions (iteration 2)

Status: proposal · Date: 2026-11-24

This document answers the brief's open questions and narrows the primitive set before Phase 1 begins. It is written against **UI SDK** (`@ui-sdk/*`, Vercel Labs, beta, Apache-2.0, released 2026-11-13).

---

## 0. What UI SDK already gives us, and what it lacks

UI SDK is a browser-only behavior kernel plus an in-page agent bridge.

| UI SDK has | Route SDK must add |
|---|---|
| `definePrimitive({ name, state, api, slots, agent })` | Server capabilities (queries, actions, workflows) |
| `createAgent({ allow })` → `snapshot()`, `act({ steps })`, `query()`, `subscribe()` | `discover()`, `open()`, server-side `act()`, `resume()` |
| `agentTools` and `registerTools()` (WebMCP, `document.modelContext`) | The same exposure path for server capabilities |
| Change events tagged `source: "agent"`, cancellable | Actors, ownership, handoffs |
| `data-agent-secret`, `data-agent-hidden`, `data-agent-confirm` | Field-level visibility that persists into history |
| Per-instance stores | Persistent execution history (the execution store) |
| — | A manifest and discovery protocol |
| — | Routing, so the agent can open a UI without navigating to it |

**Consequence:** Route SDK is not a parallel UI layer. It is the **server + routing + history** half that UI SDK does not have. On the client it wraps UI SDK's bridge so that an agent sees one object.

---

## 1. Packaging (Q1)

- Route SDK is a standalone project that depends on UI SDK. It is not affiliated with Vercel, and the name or docs must not imply that it is.
- `@ui-sdk/core` is a **peer dependency of the client packages only**. The server packages must not depend on UI SDK.

```
@route-sdk/core       define*, types, policy evaluation, manifest builder, event model (zero runtime deps)
@route-sdk/server     fetch-standard handler: (Request) => Response — mounts in Next, Nuxt, Hono, SvelteKit, …
@route-sdk/client     browser bridge: wraps @ui-sdk/*/agent, adds discover/open/act/resume, WebMCP registration
@route-sdk/vue        surface registration composables; react, next, svelte, solid and web (custom elements) adapters
@route-sdk/nuxt       Nuxt module: mounts the server handler in Nitro, auto-imports server/capabilities/,
                      injects the manifest <link>, wires surfaces to the Nuxt router, installs the client bridge
@route-sdk/store-*    execution store adapters: memory (dev/test), sql (prod)
@route-sdk/test       simulation actors, replay, privacy assertions
@route-sdk/cli        discover / generate / inspect / validate
```

---

## 2. Smaller primitive set

The brief lists nine primitives. The design constraint is "small and composable", so the set collapses to the following.

| Keep | Why |
|---|---|
| `defineQuery()` | Read. Optional `live: true` (with `invalidatedBy`) replaces `defineResource()`. Streamed over SSE, see 004. |
| `defineAction()` | Mutation. |
| `defineWorkflow()` | Composes queries, actions and handoffs. Resumable, see 006. |
| `surfaces` (a field, not a function) | Connects a capability to UI surfaces. A property of the capability, not a separate registry. |
| `wf.handoff(capability)` (a workflow step, not an export) | Hands a step to the person inside a workflow. Outside workflows, a handoff is automatic: an agent calling an `owner: "user"` action gets one (§6). |
| `createRouteTest()` | Lives in `@route-sdk/test`, not in core. Returns the `defineTest` of §10. |

| Drop | Replacement |
|---|---|
| `defineCapability()` | A capability is any query, action or workflow. "Capability" is the umbrella word in docs and the manifest, not a function. |
| `defineResource()` | `defineQuery({ live: true })` |
| `defineActor()` | Actors are a fixed union: `user`, `agent`, `system`. Custom roles belong to the app's own permission function. |

---

## 3. UI/server binding without framework coupling (Q2)

The server never references components. It references **surface ids**, which are strings. The client maps those ids to something it can open.

```ts
// server — framework-free
export const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the signed-in user's password and revoke other sessions.",
  input: z.object({ current: z.string(), next: z.string() }),
  fields: { current: { secret: true }, next: { secret: true } }, // visibility, see §6
  owner: "user",
  permission: ({ principal }) => principal.authenticated,
  surfaces: [
    { id: "password-form", kind: "page", href: "/settings/security#password" },
    { id: "password-form", kind: "modal" },
  ],
  handler: async ({ input, ctx }) => auth.changePassword(ctx.userId, input), // existing code
})
```

```ts
// client — Vue adapter (Nuxt: auto-imported)
const overlay = useOverlay() // Nuxt UI
useSurface("password-form", {
  modal: () => overlay.create(PasswordChangeModal).open(), // settles on close: open() waits for data-surface instead
})
```

`agent.open("account.change-password")` resolves in this order:

1. If a registered client opener for the surface exists (modal or embedded), call it.
2. Otherwise navigate to `href`, using the router adapter for SPA navigation and a full load as fallback.
3. Wait until the surface's `data-surface` root is in the DOM. An opener's return value is ignored, except a rejection.
4. Return the snapshot **scoped to that surface**, so the agent continues with ordinary UI SDK `act({ steps })`. Scoping is by difference: the components that were not on the page before opening. When the surface was already shown, every on-page component is returned.

A surface id matches a UI SDK primitive's `name` (or a `data-surface` attribute on a wrapper). This match is the only link between the two SDKs.

---

## 4. Manifest and discovery (Q4)

The agent can arrive on any page, so every page advertises the manifest.

- `<link rel="agent-capabilities" href="/.well-known/agent-capabilities.json">` is injected into every page's `<head>` by the server adapter.
- `GET /.well-known/agent-capabilities.json` is **public and static**. It lists capability ids, descriptions, input and output JSON Schema (converted from Standard Schema: zod, valibot, arktype), owner, surfaces, and flags (`confirm`, `irreversible`). It never contains data. It lists the highest version of each id, and leaves out capabilities marked `listed: false` (admin tools an app would rather not advertise); session-aware discovery shows those only to callers who may use them.
- `GET /_route/capabilities?q=password` is the **session-aware** endpoint. It returns the same entries filtered to what the current principal may use, with `available: false, reason` for the rest. `agent.discover()` calls this endpoint.
- `window.routeSdk` (the bridge) and WebMCP `registerTools()` are two ways to reach the same in-page object. See §5.

Manifest entry, abridged:

```json
{
  "manifest": "route-sdk/2",
  "capabilities": [{
    "id": "account.change-password",
    "kind": "action",
    "version": 1,
    "description": "Change the signed-in user's password and revoke other sessions.",
    "inputSchema": { "$ref": "#/schemas/account.change-password.input" },
    "annotations": { "readOnlyHint": false, "consequentialHint": true, "untrustedContentHint": true },
    "owner": "user",
    "secretFields": ["current", "next"],
    "output": { "agent": "status" },
    "surfaces": [{ "id": "password-form", "kind": "page", "href": "/settings/security#password" }],
    "confirm": true
  }]
}
```

Versioning: `version` is per capability and appears in the manifest. When several versions of one id are registered, the server runs the highest; callers cannot pin an older one. Serving several versions during a deprecation window is deferred (003, Deferred).

---

## 5. Browser-side agent execution without MCP (Q5)

The brief's argument holds. The user is already authenticated in their browser, so an in-page agent needs no setup, OAuth or developer configuration. Three entry points lead to one bridge:

1. **In-page object.** `createRouteAgent()` wraps UI SDK's `createAgent()` and is exposed on `window.routeSdk` behind an opt-in flag. Browser-extension agents and built-in browser agents call it directly.
2. **WebMCP.** It registers one tool per available capability and `route_open`, beside UI SDK's `snapshot`, `act`, `query`. See 002. When the browser does not provide `document.modelContext`, this does nothing. This is a browser API, not an MCP server, so it fits "no MCP required".
3. **Same-origin HTTP.** `POST /_route/act` is used by the bridge internally. It is also reachable by out-of-page agents that hold a delegation grant (below).

### Implementation notes (Phase 1)

- **One object.** `act({ steps })` and `query({ text })` go to UI SDK. `act({ capability })` and `query({ capability })` go to the server. `snapshot` and `subscribe` are UI SDK's own.
- **The bridge never acts as the user.** `createRouteRuntime()` returns `{ agent, call }`. Only `agent` is exposed to agents (`window.routeSdk`). `call` can act as the user and stays in app code.
- **A handoff opens the surface.** On a handoff, `act` opens the surface and returns the UI SDK components that appeared. The agent can continue with `act({ steps })` on whatever the user leaves to it.
- **The UI enforces ownership too, through UI SDK's change `source`.** A user-owned form cancels value changes whose `source` is `"agent"`. `useCapability().run(input, { source })` sends a press made by the agent as the agent, so the server returns a handoff instead of running the action. The server stays authoritative. The UI check gives the agent a clear, early refusal.
- **Page events reach the agent without input.** The bridge emits:
  - `handoff.requested` (with the reason);
  - `handoff.opened`;
  - `action.completed` (with output);
  - `action.failed`;
  - `agent.called`, one per bridge call. It names the method, the target and the outcome, never arguments.

  This previewed the agent projection of §7. With a store, events of a workflow now come from its stream, projected, and the page no longer reports them itself (007).
- **Step results report refused changes.** UI SDK reports a canceled change as a successful step with no `changes`. `act({ steps })` adds `ignored`, which lists the `set…` steps whose requested value differs from the value the component holds afterwards. A choice named by its label counts as a match. The result also carries `events`, the route events the steps caused, such as a press that handed off.
- **Handoff drafts.** When an agent's call is handed off, the runtime keeps its input as a draft. Fields the manifest lists as secret are removed. If the manifest can't be read, nothing is kept. A surface takes the draft once with `useHandoffDraft(capability, apply, { after })` and pre-fills its form after loading current values. A draft is the agent's proposal, so the form validates it like user input. The user still saves.

### The security problem the brief doesn't name yet

Same-origin plus the user's cookie means the agent **inherits the user's session**. That contradicts §8 of the brief ("the agent must never automatically inherit everything the human can access"). The fix is a **delegation grant**:

- When an agent first calls the bridge, the server mints a grant after the user approves it in UI the agent cannot drive. That UI is a `data-agent-confirm` surface.
- The grant is scoped to capability ids or globs, has an expiry, and is bound to the session.
- Bridge calls carry `Route-Actor: agent` + `Route-Grant: <token>`. The server evaluates permission **as the agent**, which means intersecting the grant with the user's permissions.
- Done in Phase 3: see [008](./008-delegation-grants.md), which also adds one-time tickets for a person's calls.

**Honest limit:** an agent with raw DOM or devtools access (an extension) can bypass the bridge and act as the human. The same applies to UI SDK's `data-agent-secret`. The framework guarantees what it **hands** the agent and what it **records**. It does not guarantee what a hostile in-page script can scrape. Documentation must say this plainly. Stronger isolation, for example rendering handoff surfaces in a separate origin, is a possible later option, not a Phase 1 feature.

---

## 6. Composing permission, ownership and visibility (Q6)

These are three independent checks, evaluated in a fixed order:

```
1. permission(principal, capability, input)  → may this principal invoke it at all?   (app function, server)
2. owner(capability | step) ∋ actor.kind     → may this actor kind perform it?        (declarative)
3. visibility(field | event, audience)       → what each audience may see afterwards  (declarative)
```

| permission(user) | owner admits agent | Result of `agent.act()` |
|---|---|---|
| no | — | `403 forbidden` |
| yes | yes (`agent`, `shared`) | executes as agent (grant ∩ user permissions) |
| yes | no (`user`) | **automatic handoff:** returns `{ status: "handoff", workflowId, surface }` and opens the surface for the human |
| yes | `system` | `403`. Only server code invokes it. |

Implementation notes (Phase 1):

- `permission` receives the principal only, never the input. This lets discovery and handoff decisions evaluate it without a valid input. Checks on a specific resource ("may this user edit this document?") belong in the handler, which throws a `RouteError`.
- The actor comes from the `Route-Actor` header. Without delegation grants it is **self-declared**: a caller can claim `user` and skip a handoff. With grants (Phase 3, [008](./008-delegation-grants.md)), an agent call needs a grant, and a `user` call that an agent couldn't make needs a one-time ticket. Code running in the page can still imitate the client; 008 states that limit.
- Endpoints: `POST /_route/act` runs actions, and `POST /_route/query` runs queries. Responses are `{ status: "ok", output }`, `{ status: "handoff", reason, surfaces }` (HTTP 202) or `{ status: "error", error: { code, message, issues? } }`.

Visibility has three audiences, `user`, `agent` and `system`, and two strengths:

- `secret: true` is **redacted before persistence**. The value never reaches the store, logs or any projection. The handler receives it in memory only. On the client it maps to UI SDK's `data-agent-secret`.
- `visibility: { agent: "status" | "summary" | "full" }` is applied **at read time** by store projections.

Both apply to **top-level input fields only**. A secret nested in an object or array, such as `{ card: { number } }`, is covered by marking the whole top-level field (`card`) secret; there is no path syntax.

Output has the same strengths: `outputPolicy.secret` (`true` or top-level keys) is removed before persistence, and `outputPolicy.visibility.agent` applies at read time. A capability with a secret output can't be a workflow step, since steps are replayed from history.

Defaults: the owner is `user`. Agent visibility of action input is `"status"`. Output is `"status"` for a `user`-owned or `confirm` action, whose output comes from a step the agent couldn't take, and `"full"` otherwise, since the agent could call it and read the output anyway. A new capability is therefore closed until the developer opens it.

**`owner: "agent"` is kept on purpose.** An agent-owned capability refuses a human caller with `403 not-owner` rather than handing off, since there is no one to hand it to. It is rare, because the agent acts on the user's behalf, so an agent's rights are normally a subset of the user's. It stays because it costs nothing (one entry in `ADMITS`) and has real uses:

- records that must come from the agent, such as "AI reviewed this and flagged 3 issues", which a human must not be able to forge;
- agent bookkeeping, such as progress reports or scratch notes, which mean nothing to a human;
- agent-only plumbing, such as requesting a handoff.

A human loses nothing by the refusal: they have their own capabilities for the real work. `user` and `shared` remain the common choices.

---

## 7. Execution store (Q3)

The store is an **append-only event log with checkpoints**. Pinia and TanStack Query are client caches of UI state, so they are the wrong layer and need no adapters.

Decision: core defines the event model and one interface. Two adapters ship. The final shapes are in [005](./005-event-model.md): the event type is named `ExecutionEvent`, and `append` takes `(workflowId, events)`.

```ts
interface ExecutionStore {
  append(events: RouteEvent[]): Promise<void>         // secrets already stripped
  read(workflowId: string, audience: Audience): AsyncIterable<RouteEvent> // projection applied
  checkpoint(workflowId: string, state: unknown): Promise<void>
  latest(workflowId: string): Promise<Checkpoint | null>
  subscribe(workflowId: string, audience: Audience, fn: (e: RouteEvent) => void): () => void
}
```

- `@route-sdk/store-memory` is for dev and tests.
- `@route-sdk/store-sql` is for production. Start with one SQL dialect (Postgres) through a thin query layer, and add SQLite later.
- TanStack Query and SWR integration is an optional ~20-line helper that invalidates query keys when `action.completed` events arrive. It is not a store adapter.

Event shape:

```ts
type RouteEvent = {
  id: string; workflowId: string; seq: number; at: string
  actor: { kind: "user" | "agent" | "system"; id: string }
  type: string                 // "action.started" | "action.completed" | "handoff.opened" | "handoff.completed" | …
  capability?: string
  data?: unknown               // per-audience projection applied on read
  idempotencyKey?: string
}
```

---

## 8. Synchronizing workflow state (Q9)

Your intuition is right, made concrete: **the store is the source of truth, the server is the only writer, browsers are subscribers.**

```
agent/user ──act──▶ server ──append──▶ store
                                         │
          browser ◀──SSE (projection)────┘   per audience
```

- The browser opens one SSE stream per active workflow: `GET /_route/workflows/:id/events`. It receives the projection for its audience, so the agent bridge receives the agent projection.
- UI primitives update through UI SDK's controlled-state convention (`value` + `onValueChange`), driven by events.
- Resumption: `agent.resume({ workflowId })` = `latest(checkpoint)` + replay of the events after it. No browser state is required, so a resumed workflow survives reloads and device changes.

---

## 9. Migrating existing code (Q7)

Agreed that a rewrite is acceptable, and agentic coding makes it cheap **if it is properly bound**. Concretely:

- **Level 1 is still a one-liner.** `defineAction({ id, input, handler: existingServerFn })`. The schema can be inferred from an existing zod or valibot schema if one is present.
- **Rewrites are for the agent to do.** Ship a skill (`npx skills add route-sdk`), as UI SDK does, together with `route-sdk discover`. The command scans route handlers and server functions and emits **draft** capabilities that are closed by default (`owner: "user"`, agent visibility `status`). Then `route-sdk validate` fails CI when a capability lacks `permission`, or when an input field named like a secret (`password`, `token`, `otp`, `card`…) lacks `secret: true`.
- **Approval is explicit.** Generated drafts are not exported until a developer removes `draft: true`. Implemented in `@route-sdk/cli` (010): the server leaves drafts out.

---

## 10. Dev-mode simulation (Q8)

Agreed: with dev data, the agent may freely act as the user. Two guards still apply, because they are cheap and protect against mistakes:

- `simulateUser()` throws unless the store is `store-memory` (or one explicitly marked `simulation: true`) **and** `NODE_ENV !== "production"`. It does not depend on configuration discipline.
- Privacy assertions still run in dev. The data is fake, but the test verifies that the **code** redacts correctly before real data arrives.

```ts
defineTest("compromised password", async ({ agent, user, store }) => {
  const r = await agent.act({ capability: "account.change-password", input: {} })
  expect(r.status).toBe("handoff")
  await user.complete(r.workflowId, { current: "old", next: "n3w-Secret!" })
  await agent.resume({ workflowId: r.workflowId })
  await expect(store.read(r.workflowId, "agent")).not.toContainValue("n3w-Secret!")
  await expect(store.read(r.workflowId, "agent")).toContainEvent("handoff.completed")
})
```

Implemented by `@route-sdk/test` (003 Step 10): `createRouteTest(options)` returns this `defineTest`.

---

## 11. Coexistence with non-adopting sites (Q10)

No fallback layer. Route SDK makes adopting sites better and does not try to serve the rest. Partial adoption still pays off, because UI SDK alone gives `snapshot` and `act` without Route SDK.

---

## 12. End-to-end: the compromised-password scenario

```
agent.discover("password")              GET /_route/capabilities?q=password  → account.change-password (owner: user)
agent.act({ capability })               POST /_route/act → permission ✓, owner=user ∌ agent → handoff
  ↳ server: workflow wf_1, events: action.requested(agent), handoff.opened(user)
  ↳ client: agent.open → surface "password-form" (modal opener) → mounted
user types current + new password       fields are data-agent-secret; agent snapshot shows "[redacted]"
user submits                            POST /_route/act (actor=user) → handler runs; secrets never appended
  ↳ events: action.completed{ sessionsRevoked: 3 }, handoff.completed
agent receives SSE (agent projection)   { type: "handoff.completed" }, { type: "action.completed", data: { sessionsRevoked: 3 } }
                                        (output opened with outputPolicy: { visibility: { agent: "full" } }; closed by default for user-owned)
agent.resume({ workflowId: "wf_1" })    continues: e.g. suggest enabling 2FA → next capability
```

The agent never navigates and never sees the password.

---

## 13. Phase 1 cut (revised)

1. `@route-sdk/core`: `defineQuery`, `defineAction`, surfaces, permission/owner/visibility types, manifest builder.
2. `@route-sdk/server`: fetch handler — `/.well-known/agent-capabilities.json`, `/_route/capabilities`, `/_route/act`; CSRF (same-origin + header), idempotency keys.
3. `@route-sdk/client` + `@route-sdk/vue`: `createRouteAgent()` wrapping `@ui-sdk/vue/agent`, `discover/open/act`, `useSurface`.
4. `@route-sdk/nuxt`: Nitro handler mount, `server/capabilities/` auto-import, manifest `<link>` injection, router-backed surface navigation.
5. Example app: Nuxt + Nuxt UI, `account.change-password` + `account.profile`, demonstrated end to end by an in-page agent.

Nuxt is first because it ships server (Nitro) and client in one framework, which is where Route SDK's value shows. A UI-only adoption of UI SDK needs no Nuxt module; a full-stack one does. The server handler stays fetch-standard, so Next, SvelteKit and Hono adapters remain thin follow-ups.

Workflows, handoffs, the store, SSE and grants follow in Phase 2–3. The data model above already reserves space for them, so nothing in Phase 1 needs to be redone.

## 14. Hosting and sustainability

The execution store gives the project a sustainable model: the SDK is open source, and an optional hosted runtime is sold. This shapes the design now, because the boundary between the two must be visible in the code from Phase 1.

### The store interface is a public contract

- `ExecutionStore` (§7) is a **stable, versioned, public API**. A hosted backend is one implementation of it, with no private API, hidden capabilities or special-case branches in core.
- Core, server and client packages must never import a hosted package, and must never call a network endpoint that the developer has not configured.
- Telemetry is off by default. If it ever exists, it is opt-in.

### Self-hosting is first-class

- `store-memory` and `store-sql` are tested to the same standard as any hosted backend, against one shared conformance suite (`@route-sdk/store-conformance`), which any third-party adapter can also run.
- The execution inspector runs locally against any store. A hosted version may add retention, teams, alerting and cross-environment search, but it is not required to debug a workflow. Implemented as `@route-sdk/inspector` (009).

### What a hosted service would sell

Storage itself is a commodity. The value is in what is costly to operate:

| Hosted value | Why self-hosting is painful |
|---|---|
| Realtime fan-out | Long-lived SSE connections, reconnection, multi-tab and multi-device delivery at scale |
| Inspector with history | Production timelines, replay from checkpoints, team access |
| Audit and compliance | Retention policies, tamper-evident logs, export, data residency |
| Grant management | Which agents hold which delegations, revocation, anomaly alerts |
| Agent identity (later) | A shared registry of known agents across many adopting sites |

### Privacy is part of the offer

- Secret fields are stripped **in the customer's process** before `append()` (§6). A hosted store never receives passwords, one-time codes or payment data. This must be enforced by core, not by the hosted backend.
- Agent-visible and user-visible history still identify who did what and when, so it is personal data. The hosted service needs data residency choices, configurable retention and a data processing agreement from the first customer.

### Provider-agnostic, first-class integrations

Follow the NuxtHub pattern: the project works on any host, and hosting platforms may offer deep, first-class integrations on top of the public store interface. A host integration can provision a store, wire environment config, and surface the inspector in its dashboard. It must not need changes to core. Who operates the hosted runtime, whether this project, a platform or both, is deliberately left open.

### Licensing

- SDK packages, store adapters and the local inspector: Apache-2.0, matching UI SDK.
- The hosted control plane may be closed or source-available. It must not be needed for any feature documented as open source.

## Open after this iteration

- ~~Grant UX: how a user approves an agent once without a tiring prompt on every capability.~~ Answered in [008](./008-delegation-grants.md): one connect dialog, scopes the agent asks for, an expiry.
- ~~Does WebMCP's `consequentialHint` map cleanly onto `confirm`/`irreversible`?~~ Settled in 002 §A.5.
- ~~Multi-tab: which tab receives `open()` when the workflow is shared.~~ The tab that last had focus: see 007.
- ~~Read UI SDK's "History and Undo" and "Run the Model on Your Server" docs before fixing the event model.~~ Done in 005: the store records capability calls only, and UI-level undo stays UI SDK's.
