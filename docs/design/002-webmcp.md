# 002 — WebMCP integration

Status: implemented (Task 6 pending) · Date: 2026-11-25 · Updated: 2026-11-30 (review 9.2) · Spec read: WebMCP Draft Community Group Report, 24 November 2026

This document has two parts. Part A is the decision and its reasons. Part B is an implementation plan written for an agent that has not seen the design discussion. Part B is self-contained: follow it top to bottom.

---

# Part A — Decision

## A.1 Verdict

Adopt WebMCP as the **in-page transport** for Route SDK. Do not adopt it as the capability model.

Route SDK stops presenting itself as a parallel protocol. It becomes the way a full-stack app **produces good WebMCP tools**: server-defined, permission-filtered, ownership-aware and handoff-safe. This is the same move as UI SDK: depend on the layer that exists, add only what it lacks.

## A.2 What WebMCP covers, and what it does not

WebMCP (`document.modelContext.registerTool`) standardizes one thing: a loaded page hands JSON-Schema tools to the browser's agent, and the browser calls `execute`.

| Concern | WebMCP | Route SDK keeps |
|---|---|---|
| Page exposes tools to a browser agent | `registerTool({ name, description, inputSchema, annotations, execute })` | Nothing. Use WebMCP. |
| Unregistering | `AbortSignal` in register options | Nothing. Use WebMCP. |
| Risk hints | `readOnlyHint`, `consequentialHint`, `untrustedContentHint` | Map `confirm` / `irreversible` / `kind` onto them. |
| Disabling per site | `Permissions-Policy: tools=()` | Nothing. Document it. |
| Discovery before a page loads | None. Tools exist only while the page's JS runs. | `/.well-known/agent-capabilities.json` |
| Server execution without UI | None. `execute` is page JS. | `/_route/act`, `/_route/query` |
| Who may do it: permission, owner, handoff | None. | §6 of 001 |
| Secret fields | None. | `secretFields`, drafts without secrets |
| Opening the right UI from any page | None. | Surfaces, `open()` |
| History, resume, multi-device | None. | Execution store (Phase 3) |
| Agent identity and delegation | None. | Grants (Phase 3) |

The right column is Route SDK's product. The left column is plumbing Route SDK should stop owning.

## A.3 Why lean on it instead of competing

- **Distribution.** Browser agents (Chrome first) will read WebMCP tools natively. Route SDK capabilities then work in those agents with no skill, no `window.routeSdk` knowledge and no extension.
- **UI SDK already does it.** UI SDK's `registerTools()` publishes `snapshot`, `act` and `query` through WebMCP. Route SDK publishing its capabilities beside them gives a browser agent one coherent tool list.
- **Positioning.** "A Route SDK app is a good WebMCP citizen, plus server, ownership and history" is easier to adopt and to pitch than a second standard.
- **The manifest becomes a natural upstream proposal.** WebMCP has no static discovery. Route SDK's manifest, shaped like WebMCP tool dictionaries, is a concrete candidate for that gap.

## A.4 Risks and how the plan contains them

- **The spec is an incubation draft, not a W3C standard.** The entry point already moved from `navigator.modelContext` to `document.modelContext`. All WebMCP code lives in one client module, behind feature detection, so a spec change touches one file.
- **Browser support is narrow.** Registration does nothing where `document.modelContext` is missing. `window.routeSdk` stays, because agents that drive a browser through JavaScript (Orca, Playwright, Chrome automation) need it today.
- **A full page navigation destroys the document during a tool call.** The plan defers navigation until after the tool result is returned when the app has no SPA router (B.5).
- **WebMCP gives no agent identity.** A browser agent's call is treated as `actor: agent`, like the bridge. Delegation grants remain the Phase 3 fix.

## A.5 Decisions made here

1. **One WebMCP tool per available capability**, named by capability id with `.` as `_` (`account_update-profile`). Dots are legal in WebMCP names, but model APIs take tool names matching `^[a-zA-Z0-9_-]+$`, so `core`'s `toolName(id)` swaps them; ids hold no `_`, so a name maps back to one id (review 9.2). This is the idiomatic WebMCP shape: the browser's tool list *is* discovery.
2. **One extra tool, `route_open`**, to open a capability's surface without calling it. It cannot collide with a capability's tool name: `route.` ids are reserved.
3. **No `discover`, `manifest` or generic `act` tools over WebMCP.** Per-capability tools replace them. They stay on `window.routeSdk`.
4. **Only capabilities with `available: true`** in session-aware discovery are registered. The list is refreshed after an action completes, because login and logout change it.
5. **Handoff capabilities are registered too.** Their description says the person must finish them. Secret fields are removed from their input schema, because drafts drop them anyway.
6. **Expected failures resolve, they don't reject.** A rejected `execute` reaches the agent as a bare `OperationError`. The result JSON carries `status: "error"` with code and message instead.
7. **UI SDK's own tools are registered with UI SDK's `registerTools()`**, not re-implemented. The default `allow` never answers for a person.
8. **Opt-in.** `webmcp: false` by default, like `exposeOnWindow`. The example app turns it on.
9. **The manifest aligns with WebMCP field names.** `input` becomes `inputSchema`, entries gain `annotations` and an optional `title`, and the version becomes `route-sdk/2`. The user accepted rewrites over compatibility shims.
10. **Annotation mapping** answers 001's open question:

| Capability | `readOnlyHint` | `consequentialHint` | `untrustedContentHint` |
|---|---|---|---|
| query | `true` | `false` | `true` |
| action | `false` | `confirm \|\| irreversible` | `true` |

`untrustedContentHint` is always `true`, because outputs can hold text other users wrote.

## A.6 Later, not in this plan

- When WebMCP ships stable, the `route-sdk` skill could call `document.modelContext.getTools()` and `executeTool()` instead of `window.routeSdk`, and the bridge could shrink to a dev tool.
- **Waiting for the person instead of stopping the agent** (review 5.15). WebMCP passes `execute` a client with `requestUserInteraction(callback)`. A handoff tool could use it to keep the call open while the person finishes the form, then resolve with the outcome, instead of telling the agent to stop. Needs a browser that implements it, and a timeout for a person who walks away.
- `outputSchema` per capability (core has no output schema yet).
- Tagging `agent.called` events with `via: "webmcp"` for the dev activity panel.
- Proposing the manifest to the WebMCP Community Group as declarative discovery.
- **Tool count and the agent's context window.** Every registered tool's description and schema enters the agent model's prompt on each turn. Network cost is negligible: discovery is one request of a few kilobytes when the app starts, plus one after each completed action. Tool count is the real limit: a few dozen tools are fine, hundreds degrade tool choice and cost tokens. When a catalog grows that large, pick one or more of:
  - register site-wide capabilities plus those whose surfaces belong to the current section;
  - above a threshold, register two generic tools, `route_discover` and `route_call`, instead of one tool per capability;
  - a per-capability flag that keeps a capability off WebMCP.

---

# Part B — Implementation plan

## B.0 Ground rules for the implementer

- Repo: pnpm monorepo. Node ≥ 22. Commands run from the repo root.
- Baseline first. Run these before any change and note failures that already exist:

  ```sh
  pnpm install
  pnpm build
  pnpm check
  ```

- Do the tasks **in order**. Run `pnpm build && pnpm check` after each task. `pnpm check` runs formatting, lint (oxlint), typecheck, unused-code detection (knip) and tests. Do not start the next task while the current one fails.
- Do not add dependencies. Do not add compatibility shims for the old manifest shape.
- Server packages (`core`, `server`) must never import `@ui-sdk/*`. Only `client` may.
- Do not change UI SDK files in `node_modules`.
- Formatting is owned by oxfmt (`pnpm format`). Keep `.ts` extensions in relative imports inside `src`.
- The repo has Claude Code hooks. After each file edit, a hook formats and lints that file and sends back lint errors. Before you stop, another hook runs lint, typecheck and knip. Fix what they report at the root cause. Do not add `oxlint-disable` comments unless a rule is wrong for that line, and then explain why after ` -- `.
- Rules that matter for this plan:
  - **No unused variables.** Do not declare anything a later task will use. Add it in the task that uses it.
  - **No unused exports (knip).** Export only what `index.ts` re-exports or a test imports.
  - **No floating promises.** Every promise is awaited, returned, ended with `.catch(...)` or prefixed with `void`.
  - **No non-null assertions (`!`) in `src`.** Tests may use them.
  - **Type-only imports use `import type`.**
  - **`console` only as `console.warn` or `console.error`** in `src`.
- Commit once per task with a Conventional Commits message, on a branch named `feat/webmcp`. Do not push.

## B.1 Task 1 — Core: WebMCP-shaped manifest entries

Files: `packages/core/src/define.ts`, `packages/core/src/manifest.ts`, `packages/core/test/*`.

1. In `define.ts`, add an optional `title?: string` to `CapabilityBase`, right after `id`. Doc comment: `/** Short human label. Browsers may show it when asking the person to approve a tool call. */`
2. In `manifest.ts`:
   - Change `MANIFEST_VERSION` to `"route-sdk/2"`.
   - Add and export:

     ```ts
     /** WebMCP tool annotations (WebMCP draft, `ToolAnnotations`). */
     export interface ToolAnnotations {
       readOnlyHint: boolean
       consequentialHint: boolean
       untrustedContentHint: boolean
     }

     export function toolAnnotations(capability: Capability): ToolAnnotations {
       const isAction = capability.kind === "action"
       return {
         readOnlyHint: !isAction,
         consequentialHint: isAction && Boolean(capability.confirm || capability.irreversible),
         // Outputs can hold text other users wrote.
         untrustedContentHint: true,
       }
     }
     ```

   - In `ManifestEntry`: rename `input` to `inputSchema` (same type and doc comment). Add `title?: string` and `annotations: ToolAnnotations`.
   - In `toManifestEntry`: set `inputSchema: inputJsonSchema(capability.input)`, `annotations: toolAnnotations(capability)`, and `title` only when the capability has one (`if (capability.title) entry.title = capability.title`).
3. Find every reader of the old field and update it:

   ```sh
   grep -rn "\.input\b\|\"input\"\|input:" packages/*/src packages/*/test examples/*/app examples/*/server examples/*/test apps/docs/app skills
   ```

   Only manifest-entry reads change. Capability definitions (`input: z.object(...)`) and act bodies (`{ capability, input }`) keep `input`.
4. Tests in `packages/core/test/` (add a `manifest.test.ts` if none covers the manifest):
   - A query entry has `annotations` `{ readOnlyHint: true, consequentialHint: false, untrustedContentHint: true }`.
   - An action with `confirm: true` has `consequentialHint: true`. One with `irreversible: true` too. A plain action has `false`.
   - `title` appears when set and is absent when not.
   - `buildManifest(...).manifest === "route-sdk/2"`.
   - `inputSchema` holds the JSON Schema, and the key `input` is absent.

Acceptance: `pnpm build && pnpm check` passes. `grep -rn "route-sdk/1" packages examples` returns nothing (update test fixtures, such as `manifest` in `packages/client/test/runtime.test.ts`).

## B.2 Task 2 — Client: abort signal and deferred open

File: `packages/client/src/index.ts`, tests in `packages/client/test/runtime.test.ts`.

WebMCP passes an `AbortSignal` to `execute`, and a full page load during a tool call kills the call. The runtime needs both before the WebMCP module can exist.

1. **Signal.** Add `signal?: AbortSignal` to:
   - the options object of `call(...)` (both the `RouteRuntime` interface and the implementation). Pass it to `fetchImpl` as `signal`. When the fetch rejects because the signal aborted, return `{ status: "error", error: { code: "aborted", message: "The call was cancelled." } }` instead of `network_error`. Check `options.signal?.aborted` in the `catch`.
   - the capability forms of `RouteAgent.act` and `RouteAgent.query`. Thread it to `call`.
2. **Deferred open.** Change the `open` field of the capability form of `act` to `open?: boolean | "deferred"`. In `actOnCapability`:
   - `false`: unchanged (no open).
   - `true` or `undefined`: unchanged (await open, emit `handoff.opened`, return `opened`).
   - `"deferred"`: return the handoff result immediately, then open on the next task:

     ```ts
     setTimeout(() => {
       open(input.capability, result.surfaces)
         .then((opened) => emit({ type: "handoff.opened", capability: input.capability, surface: opened.surface.id }))
         .catch(() => {})
     }, 0)
     return result
     ```

   The draft must still be stored before returning (it already is: `storeDraft` runs first).
3. Tests:
   - `act({ capability, signal })` passes the signal to fetch (assert `fetch.mock.calls[0][1].signal`).
   - An aborted signal yields `error.code === "aborted"`. Use a fake fetch that rejects with `new DOMException("aborted", "AbortError")` when `init.signal.aborted`.
   - `open: "deferred"` returns without `opened`, and `navigate` is called after `await new Promise((r) => setTimeout(r, 0))`.

## B.3 Task 3 — Client: the WebMCP module

New file: `packages/client/src/webmcp.ts`. It is the **only** file that knows WebMCP exists. Everything below goes in it unless stated otherwise.

### Local types

There are no published types for WebMCP. Declare the minimum, matching the 24 November 2026 draft:

```ts
import type { ActResponse, DiscoverEntry, ToolAnnotations } from "@route-sdk/core"

/** WebMCP `ModelContextTool`. */
export interface WebMcpTool {
  name: string
  title?: string
  description: string
  inputSchema?: Record<string, unknown>
  annotations?: Partial<ToolAnnotations>
  execute: (input: Record<string, unknown>, options: { signal: AbortSignal }) => Promise<unknown>
}

/** The part of WebMCP's `ModelContext` Route SDK uses. Not exported: only this file needs it, and knip flags unused exports. */
interface ModelContextLike {
  registerTool(tool: WebMcpTool, options?: { signal?: AbortSignal }): Promise<void> | void
}

/** `document.modelContext`, or the `navigator` getter older Chrome builds used. */
export function getModelContext(): ModelContextLike | undefined {
  if (typeof document === "undefined") return undefined
  const fromDocument = (document as { modelContext?: ModelContextLike }).modelContext
  const fromNavigator = (globalThis.navigator as { modelContext?: ModelContextLike } | undefined)?.modelContext
  return fromDocument ?? fromNavigator
}
```

### Pure helpers (export them, they are unit-tested)

```ts
export const OPEN_TOOL = "route_open"

const HANDOFF_NOTE =
  " The person must finish this themselves. Calling it opens the form for them, pre-filled with the non-secret values you send. Then stop and tell them what is left to do."

export function toolDescription(entry: DiscoverEntry): string {
  return entry.mode === "handoff" ? entry.description + HANDOFF_NOTE : entry.description
}

/** The entry's input schema, without secret fields when the person must finish the call. */
export function toolInputSchema(entry: DiscoverEntry): Record<string, unknown> {
  const schema = entry.inputSchema ?? { type: "object", properties: {} }
  if (entry.mode !== "handoff" || entry.secretFields.length === 0) return schema
  const secret = new Set(entry.secretFields)
  const properties = Object.fromEntries(
    Object.entries((schema.properties ?? {}) as Record<string, unknown>).filter(([name]) => !secret.has(name)),
  )
  const result: Record<string, unknown> = { ...schema, properties }
  if (Array.isArray(schema.required)) result.required = schema.required.filter((name: unknown) => !secret.has(String(name)))
  return result
}

/** What `execute` resolves with. Expected failures resolve too: a rejection reaches the agent without its message. */
export function toolResult(response: ActResponse & { opened?: { surface: { id: string }; components: unknown[] } }): unknown {
  if (response.status === "ok") return { status: "ok", output: response.output }
  if (response.status === "error") return { status: "error", error: response.error }
  return {
    status: "handoff",
    reason: response.reason,
    message: "This needs the person. Its form is open for them. Do not retry or look for another way. Tell them what is left to do.",
    ...(response.opened ? { surface: response.opened.surface.id, components: response.opened.components } : {}),
  }
}
```

Check `DiscoverEntry` in `packages/core/src/protocol.ts`: it extends `ManifestEntry`, so after Task 1 it has `inputSchema`, `annotations`, `title`.

### Registration

```ts
import { registerTools, type createAgent } from "@ui-sdk/core/agent"
import type { RouteAgent } from "./index.ts"

type Allow = Parameters<typeof registerTools>[1]["allow"]

export interface WebMcpOptions {
  /** Also register UI SDK's `snapshot`, `act` and `query`. Defaults to true. */
  uiTools?: boolean
  /**
   * Decides each UI step the browser's agent asks for (UI SDK's `allow`).
   * The default refuses steps the page marked for a person, and allows the rest.
   */
  allow?: Allow
}

export interface WebMcpRegistration {
  /** Re-read discovery and replace the registered capability tools. */
  refresh(): Promise<void>
  /** Unregister every tool. */
  stop(): void
}

interface Deps {
  agent: RouteAgent
  ui: () => ReturnType<typeof createAgent>
  /** Discovery as the agent, without `agent.called` events: a refresh is not the agent's call. */
  discover: () => Promise<DiscoverEntry[]>
  /** When false, a handoff's navigation would unload the page mid-call, so it is deferred. */
  navigatesInPlace: boolean
}

export function registerWebMcp(deps: Deps, options: WebMcpOptions = {}): WebMcpRegistration { … }
```

Behaviour of `registerWebMcp`:

1. `const context = getModelContext()`. If undefined, return `{ refresh: async () => {}, stop: () => {} }`. Nothing else happens.
2. **UI tools.** Unless `options.uiTools === false`, call `registerTools(deps.ui(), { allow: options.allow ?? ((step) => !step.confirm) })` and keep the returned unregister function. Before writing the default, open `node_modules/@ui-sdk/core/dist/page/agent/agent.d.ts` and check the field name on `AgentAction` that carries the page's confirm marking. Adjust if it is not `confirm`.
3. **Capability tools.** Keep `let controller: AbortController | undefined` and a promise chain `let queue = Promise.resolve()`. `refresh()` appends one run to the chain, so two refreshes never interleave:

   ```ts
   function refresh(): Promise<void> {
     queue = queue.then(run, run)
     return queue
   }
   ```

   `run()`:
   - `let entries: DiscoverEntry[]`; `try { entries = await deps.discover() } catch { return }`. On failure keep the old tools.
   - `controller?.abort(); controller = new AbortController(); const signal = controller.signal`.
   - For each entry with `available`:

     ```ts
     register({
       name: entry.id,
       ...(entry.title ? { title: entry.title } : {}),
       description: toolDescription(entry),
       inputSchema: toolInputSchema(entry),
       annotations: entry.annotations,
       execute: (input, { signal: callSignal }) => execute(entry, input, callSignal),
     }, signal)
     ```

   - If at least one available entry has `surfaces.length > 0`, register `route_open`:
     - `description`: `"Opens the page or form where the person does one of these: <id> (<description>); … Use it to show the person something. It doesn't run anything."`
     - `inputSchema`: `{ type: "object", properties: { capability: { type: "string", enum: [ids with surfaces] } }, required: ["capability"] }`
     - `annotations`: `{ readOnlyHint: true, untrustedContentHint: true }`
     - `execute`: `await deps.agent.open(input.capability)`, resolve `{ status: "ok", surface: opened.surface.id, components: opened.components }`. On a thrown error resolve `{ status: "error", error: { code: "open_failed", message: error.message } }`.
   - `register(tool, signal)`:

     ```ts
     Promise.resolve()
       .then(() => context.registerTool(tool, { signal }))
       .catch((error: { name?: string }) => {
         // NotAllowedError: the site's Permissions-Policy turned WebMCP off. AbortError: a refresh replaced it.
         if (error?.name !== "NotAllowedError" && error?.name !== "AbortError") console.warn(`Route SDK: WebMCP could not register "${tool.name}".`, error)
       })
     ```

4. `execute(entry, input, signal)`:
   - Query: `toolResult(await deps.agent.query({ capability: entry.id, input, signal }))`.
   - Action: `toolResult(await deps.agent.act({ capability: entry.id, input, signal, open: deps.navigatesInPlace ? true : "deferred" }))`.
   - Wrap both in `try/catch`. A thrown error resolves `{ status: "error", error: { code: "internal", message: String(error?.message ?? error) } }`.
   - Going through `deps.agent` is deliberate: the call shows up as `agent.called` in the page's activity events, and the server sees `route-actor: agent`.
5. **Auto-refresh.** Subscribe with `deps.agent.onEvent`. On `action.completed`, refresh after 250 ms, debounced (one timer, reset on each event). Login, logout and role changes are actions, and they change what is available.
6. `stop()`: abort the controller, call the UI tools' unregister function, unsubscribe from events, clear the debounce timer.
7. Call `refresh()` once at the end of `registerWebMcp` (do not await it).

### Wire it into the runtime (`index.ts`)

- `RouteRuntimeOptions` gains `webmcp?: boolean | WebMcpOptions`. Doc comment: `Register capabilities and UI SDK's tools with the browser's agent through WebMCP, where the browser has it. Off by default.`
- `RouteRuntime` gains `readonly webmcp: WebMcpRegistration | undefined`.
- Near the top of `createRouteRuntime`, beside `navigate`, add `const navigatesInPlace = options.navigate !== undefined`. The Nuxt plugin passes `navigateTo`, so Nuxt apps navigate in place. The default `location.assign` does not. It belongs in this task, not Task 2, because this is where it is first read: an unused variable fails lint.
- At the end of `createRouteRuntime`, beside the `exposeOnWindow` block:

  ```ts
  const webmcp =
    options.webmcp && typeof document !== "undefined"
      ? registerWebMcp(
          { agent, ui, discover: () => discover(), navigatesInPlace },
          options.webmcp === true ? {} : options.webmcp,
        )
      : undefined
  ```

  `discover` here is the inner, untraced function already in the file. Return `webmcp` in the runtime object.
- Re-export from `index.ts`: `export { getModelContext, type WebMcpOptions, type WebMcpRegistration } from "./webmcp.ts"`.
- Watch for a circular import: `webmcp.ts` imports only **types** from `index.ts`. Use `import type`.

### Tests: `packages/client/test/webmcp.test.ts`

happy-dom has no `modelContext`. Install a fake per test and remove it after:

```ts
function fakeModelContext() {
  const tools = new Map<string, { tool: WebMcpTool; signal?: AbortSignal }>()
  const context = {
    registerTool: vi.fn(async (tool: WebMcpTool, options?: { signal?: AbortSignal }) => {
      if (tools.has(tool.name) && !tools.get(tool.name)!.signal?.aborted) throw new DOMException("duplicate", "InvalidStateError")
      tools.set(tool.name, { tool, signal: options?.signal })
    }),
    live: () => [...tools.values()].filter((t) => !t.signal?.aborted).map((t) => t.tool),
  }
  Object.defineProperty(document, "modelContext", { value: context, configurable: true })
  return context
}
afterEach(() => { delete (document as { modelContext?: unknown }).modelContext })
```

Reuse `fakeUi` and `fakeFetch` from `runtime.test.ts`. Move them into `packages/client/test/helpers.ts` and import them in both files. `/_route/capabilities` must answer `{ capabilities: [...] }`. Wait for registration with `await runtime.webmcp!.refresh()`.

Cases:

1. Without `document.modelContext`, `createRouteRuntime({ webmcp: true })` does not throw and makes no capability fetch.
2. With `webmcp` off (default), nothing is registered even when `modelContext` exists.
3. Only `available: true` entries are registered, named by id, with `annotations` from the entry.
4. A handoff entry: the description ends with the handoff note, and secret fields are gone from `properties` and `required`.
5. An entry with `inputSchema: null` gets `{ type: "object", properties: {} }`.
6. `execute` on an action calls `/_route/act` with `route-actor: agent` and resolves `{ status: "ok", output }`.
7. `execute` resolving an error: the server answers `{ status: "error", error: { code: "invalid_input", … } }`. `execute` resolves (does not reject) with that error.
8. Handoff with `navigate` given: resolves `status: "handoff"` with `surface` and `components` (copy the DOM-insertion trick from the existing handoff test in `runtime.test.ts`).
9. Handoff without `navigate`: resolves before navigation. `navigate` cannot be observed here because the default is `location.assign`. Assert instead that the result has no `surface` and that `setTimeout` scheduled the open (spy on `window.location.assign` with `vi.spyOn` if happy-dom allows it, otherwise assert only the result shape).
10. `refresh()` after discovery changes replaces the tool set: old tools' signals are aborted, new ones are live.
11. A discovery failure on refresh keeps the previous tools live.
12. An `action.completed` event triggers a refresh after the debounce. Use `vi.useFakeTimers()`.
13. `route_open` is registered only when some available entry has surfaces, and its `enum` lists exactly those ids. Refer to it as `OPEN_TOOL` imported from `../src/webmcp.ts`, which also keeps that export used for knip.
14. `stop()` leaves no live tools.
15. `registerTool` rejecting with `NotAllowedError` logs nothing (`vi.spyOn(console, "warn")`).
16. UI tools: with `uiTools` default, `snapshot`, `act` and `query` are registered. With `uiTools: false`, they are not. UI SDK's `registerTools` reads `document.modelContext` itself, so the fake must exist before `createRouteRuntime` runs.

Unit-test `toolInputSchema`, `toolDescription` and `toolResult` directly too.

## B.4 Task 4 — Vue and Nuxt

1. `packages/vue/src/index.ts` needs no change: `createRouteSdk(options)` already forwards `RouteRuntimeOptions`. Confirm with typecheck.
2. `packages/nuxt/src/index.ts`:
   - Add to `ModuleOptions`: `/** Register capabilities and UI SDK's tools with the browser's agent through WebMCP. */ webmcp: boolean`. Default `false`.
   - Put it in public runtime config: `nuxt.options.runtimeConfig.public.routeSdk = { exposeOnWindow: options.exposeOnWindow, webmcp: options.webmcp }`.
   - Functions can't go through runtime config, so the Nuxt module offers only the boolean. Apps that need a custom `allow` use `@route-sdk/vue` directly. Say so in the option's doc comment.
3. `packages/nuxt/src/runtime/plugin.ts`: read `webmcp` from config and pass it to `createRouteSdk`. The runtime already skips registration on the server.
4. Before relying on it, check that `@ui-sdk/vue/nuxt` does not already call `registerTools` itself:

   ```sh
   grep -rn "registerTools(" node_modules/.pnpm/@ui-sdk+vue*/node_modules/@ui-sdk/vue/dist --include=*.js
   ```

   If it does, default `uiTools` to `false` in the Nuxt plugin and note why in a comment.
5. `examples/nuxt-account/nuxt.config.ts`: add `webmcp: true` under `routeSdk`.

## B.5 Task 5 — Documentation and skill

Update text only where it is now wrong, and add one new section. Keep the existing tone: short sentences, no marketing.

1. `README.md`: replace the "No WebMCP registration for capabilities" bullet with one saying capabilities register as WebMCP tools when `webmcp` is on and the browser supports it.
2. `apps/docs/content/docs/4.project/1.security.md`: replace the "No WebMCP registration" bullet with:
   - Browser agents calling WebMCP tools act as `agent`, with the same handoffs as the bridge. WebMCP gives no agent identity, so grants are still needed.
   - Sites can turn WebMCP off with `Permissions-Policy: tools=()`.
3. `apps/docs/content/docs/4.project/2.roadmap.md`: mark WebMCP registration done in phase 2.
4. `apps/docs/content/docs/2.concepts/5.agent-bridge.md`: add a `## WebMCP` section with:
   - how to turn it on (Nuxt `routeSdk.webmcp: true`, Vue `createRouteSdk({ webmcp: true })`);
   - the tool list: one per available capability, `route_open`, and UI SDK's `snapshot`, `act`, `query`;
   - the annotation table from A.5;
   - the result shapes (`ok`, `error`, `handoff`) and that errors resolve;
   - that the list refreshes after actions complete, and `runtime.webmcp.refresh()` exists for other session changes.
5. `apps/docs/content/docs/3.api/1.core.md`: document `title`, `annotations`, `inputSchema`, `toolAnnotations()`, manifest `route-sdk/2`.
6. `apps/docs/content/docs/3.api/3.client.md` and `5.nuxt.md`: document the `webmcp` option and `runtime.webmcp`.
7. `skills/route-sdk/SKILL.md`:
   - In step 1, add `webmcp: typeof document.modelContext === "object"` to the detection snippet.
   - Add one line: if the agent's own browser lists the site's WebMCP tools, it may call them directly. They behave like `routeSdk.act` and `routeSdk.query`.
   - Rename `input` to `inputSchema` in the description of discover entries.
8. `docs/design/001-architecture-decisions.md`:
   - In §5, point 2: replace the sentence that lists `discover, open, query, act, resume` with "It registers one tool per available capability and `route_open`, beside UI SDK's `snapshot`, `act`, `query`. See 002."
   - In "Open after this iteration", strike the `consequentialHint` question and point to 002 §A.5.
   - Update the manifest example in §4 to `route-sdk/2`, `inputSchema` and `annotations`.

## B.6 Task 6 — Manual check in a WebMCP browser (optional, needs a person or a capable agent)

This cannot run in CI. Do it if a Chrome build with WebMCP is available. Otherwise report it as not done.

1. `pnpm dev:example`.
2. Open the app in Chrome with WebMCP enabled (a flag or an origin trial, depending on the version).
3. In devtools, run:

   ```js
   (await document.modelContext.getTools()).map((t) => t.name)
   ```

   Expected while signed in: the example's available capability ids, `route_open`, `snapshot`, `act`, `query`.
4. Run `account.change-password` through `document.modelContext.executeTool`. Expect a handoff result, the security page with the password form, and no password fields in the tool's input schema.

## B.7 Done means

- `pnpm build && pnpm check` passes.
- `grep -rn "modelContext" packages/*/src` matches only `packages/client/src/webmcp.ts`.
- `grep -rn "@ui-sdk" packages/core packages/server` matches nothing.
- The example app runs with `webmcp: true` in a browser without WebMCP, with no console errors.
- Each task is one commit on `feat/webmcp`. Nothing is pushed.
- The final report lists anything skipped (Task 6 most likely) and why.
