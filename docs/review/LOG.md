# Review log

A guided review of everything built so far, started 2026-11-26. One entry per decision.
Status: `done` (applied), `todo` (decided, not applied), `open` (to verify in a later session).

## Session 0: doc 001 (architecture decisions)

| # | Topic | Finding | Decision | Status |
|---|---|---|---|---|
| 0.1 | §2 primitives | `bind()`, `handoff()`, `defineTest()` named as primitives; code has `surfaces` field, `wf.handoff()`, `createRouteTest()` | Update the doc to match the code | done |
| 0.2 | §4 versioning | Doc promised serving several versions in a deprecation window; server runs highest version only (`packages/server/src/index.ts:161-165`) | Drop the promise; listed in 003 Deferred | done |
| 0.3 | §5 grants | Without grants, `Route-Actor` is self-declared: an agent can claim `user` and skip a handoff | Server refuses to start with user-owned capabilities, no grants and `NODE_ENV=production`, unless the app explicitly opts out | todo (Session 4) |
| 0.5 | §6 nested secrets | `secret` matches top-level input keys only (`core/src/events.ts:105-115`); a nested `password` can't be marked alone | Document it (001 §6, `FieldPolicy` comment); check `route-sdk validate` catches nested secret names | done: `validate` reports `nested-secret` (`packages/cli/src/validate.ts:138-148`) |
| 0.6 | §6 output secrets | `outputPolicy` has no `secret`: a returned token is stored in full and reaches a hosted store, breaking §14 | Add output secrets, stripped in `createEvent` like input, recorded in `redactedOutput` (`store-sql` migration 5). A secret-output capability can't be a workflow step (replay reads history); encryption deferred in 003 | done (Session 1) |
| 0.7 | §6 output default `full` | Input defaults to `status`, output to `full`. It only governs stored history (an agent's own call returns full output regardless); what matters is outputs of steps the agent couldn't take | Default by owner: `user`-owned or `confirm` actions → agent output `status`; `shared`/`agent` → `full`. Opened with `outputPolicy`. Examples open `change-password`'s count explicitly | done (Session 1) |
| 0.9 | Page events bypass visibility | `client/src/index.ts:448-450` emits `action.completed` with full `output` for every non-streamed action, the person's own calls included, to `window.routeSdk.onEvent` (`index.ts:880`), ignoring `outputPolicy` | Apply the same agent projection as history; likely needs output visibility in the manifest | todo (Session 5) |
| 0.10 | Grant scope on history reads | `GET /_route/workflows/:id/events` calls `gate.admitAgent(request, principal)` with no capability (`server/src/index.ts:350-353`), so grant scopes aren't checked: an agent granted `account.profile` can read a `billing.*` workflow given its id | Check the workflow's capabilities against the grant's scopes | todo (Session 4) |
| 0.8 | Workflow ids, writes | 🔴 `POST /_route/act` accepts any caller-chosen `workflowId` and appends to it with no owner check (`server/src/index.ts:487-502`). Owner = first event's user (`workflows.ts:48-51`), so a user can squat a predictable id and then read others' events written to it. Proven by a test (2026-11-27). Server-generated `wf_<uuid>` ids are safe from guessing | Fix: a caller-given `workflowId` must already exist and belong to the caller; new workflows always get a server `wf_<uuid>`. No race (a fresh uuid can't collide) and no store contract change | todo (Session 4) |
| 0.11 | §7 projection in adapters | Each adapter calls `project()` itself (`store-memory/src/index.ts:59,105`, `store-sql/src/index.ts:112,223`): a forgetful third-party or hosted adapter leaks | Stores return raw events; the server projects in one place. `STORE_CONTRACT` 2 | todo (Session 7) |
| 0.12 | §8 multi-instance live queries | `EventBus` defaults to in-process (`server/src/index.ts:175`); no shared bus ships, so live queries stop across instances | Export `createPostgresEventBus(sql)` from `store-sql` | todo (Session 7) |
| 0.13 | §9 `nested-secret` message | Says "move it to the top level", but marking the top-level field secret also clears it (`validate.ts:141`) | Fix the message: offer both | todo (Session 8) |
| 0.14 | §9 output secrets unchecked | `validate` reads input schemas only; outputs have no schema (`outputSchema` deferred), so 0.6 output secrets rest on the developer | Revisit when `outputSchema` lands | open |
| 0.15 | §9 secret name list | Misses `privKey`, `signingKey`, `sessionKey`, `cookie`, `credentials`, `bearer`, `authorization`, `mnemonic`, `seedPhrase` | Add them, matching adjacent word pairs (`priv`+`key`) so camelCase works. No short abbreviations: `sk`/`pk` are DynamoDB keys, `pkey` a Postgres constraint suffix; `pubkey`/`publicKey` aren't secret | todo (Session 8) |
| 0.16 | Secret-looking values | A name check never sees `sk_live_…`, `ghp_…`, `xoxb-…`, `AKIA…`, `-----BEGIN PRIVATE KEY-----` | Dev-only warning in `createEvent` when a non-secret field's value matches a known secret pattern; skips `secret: false` fields; never prints the value | done (Session 1) |
| 0.4 | §3 surfaces | Does a server surface id with no client opener and no `href` warn? Is "scoped by difference" fooled by unrelated mounts (toasts)? | Verify | open (Session 5) |

## Session 1: core `authorize`

| # | Topic | Finding | Decision | Status |
|---|---|---|---|---|
| 1.1 | Test coverage | Ordering edge cases untested: `system` before permission, `confirm` on an agent-owned action, `user-owned` winning over `confirm` | Add the three tests (`af60bd0`) | done |
| 1.2 | `owner: "agent"` | Denying a human what an agent may do looks backwards; nothing in the code uses it outside tests | Keep it: it costs nothing and protects records that must come from the agent. Rationale in 001 §6 | done |
| 1.3 | Manifest lacks output policy | Entries carry `secretFields` (input) only, so the client can't apply the agent's view to page events (0.9), and secret outputs reach `onEvent` | `ManifestEntry.output: { agent, secret? }`, from the same `agentOutputVisibility` as history | done (client use: Session 5) |
| 1.4 | Manifest lists every version | `buildManifest` listed all versions; the server runs the highest only (0.2) | List the highest version per id | done |
| 1.5 | Public manifest maps the back office | Every non-system capability is public, admin tools included (`manifest.ts:96`); not a hole (`permission` holds) | `listed: false` leaves it out of the manifest; discovery shows it only to callers who may use it | done |
| 1.6 | Drafts of unknown capabilities | `storeDraft` used `?.secretFields ?? []`: a capability missing from the manifest kept every field, secrets included (`client/src/index.ts:703`) | Keep nothing when the entry is missing | done |
| 1.7 | Plain-call workflows never end | `createWorkflowFold` left a workflow of plain calls `running` after its call completed or failed; every recorded action returns a `workflowId`, and the skill's `while (running) await changed()` would wait forever | A workflow of plain calls ends with its last call once nothing waits on the person | done |
| 1.8 | Grant `*` grows silently | `*` covered capabilities added after the person approved | Store `*` as the ids that exist at approval (`server/src/grants.ts:245-247`); prefix globs unchanged | done |
| 1.9 | `route.grant` under `*` | Can a grant holding `*` mint more grants? (`server/src/grants.ts:174,198`) | Verify | open (Session 4) |
| 1.10 | Grant token hashing | Tokens stored as unsalted SHA-256: fine only if tokens are ≥128 random bits | Verify `randomToken` | open (Session 4) |

## Session 2: `@route-sdk/nuxt` and `@route-sdk/vue`

| # | Topic | Finding | Decision | Status |
|---|---|---|---|---|
| 2.1 | Stray files in `server/capabilities/` | Every `.ts` was imported; a file without a default export became `undefined` and startup failed with `Cannot read properties of undefined (reading 'draft')` | Skip `*.d.ts`, `*.test.*`, `*.spec.*` and `_`-prefixed files or folders; the generated module names the file that exports no capability (`packages/nuxt/src/templates.ts`) | done |
| 2.2 | Convention files under `nuxt dev` | Adding `route-store.ts`, `route-grants.ts` or `route-context.ts` needed a manual restart | The watcher restarts for them too | done |
| 2.3 | No context file | Every caller silently anonymous | Dev warning when `server/route-context.ts` is missing | done |
| 2.4 | Module tests | No test of layer priority, convention files, dev-only inspector | `@nuxt/test-utils` fixture test | todo |
| 2.5 | `app.baseURL` | `<link>` and client use `/.well-known/…` from the root; the middleware sees paths under `baseURL` | Verify | open (Session 3) |
| 2.6 | Own `h3` dependency | `h3 ^1.15` as a direct dependency may bundle a second copy; matters for h3 v2 | Revisit with Nuxt 5 | open |
| 2.7 | Missing `source` runs as the person | `actorFromSource(undefined)` was `"user"`; with grants, the runtime then takes a ticket and retries, so an agent's press relayed by a handler without `source` ran a user-owned or `confirm` action (`client/src/index.ts:29,437-441`) | Without an actor, a call during an agent's `act({ steps })` is the agent's, with a console warning naming the capability; `"programmatic"` counts as no source | done |
| 2.8 | Typed capabilities | `run(input: unknown): Promise<ActResponse>`; `kind` positional | Generate `#route-sdk/types` from the capability files (like Nitro's `InternalApi`) so `useCapability(id)` infers input, output and kind | todo (feature) |
| 2.9 | Draft lost when `after` rejects | `await ready` threw: unhandled rejection, draft not applied, in all five adapters | Apply the draft anyway | done |
| 2.10 | `@route-sdk/vue` had no tests | Covered only through the Nuxt example | Add `packages/vue/test` (happy-dom) | done (started) |
| 2.11 | Building with agents | UI SDK ships docs in the package, a build skill and a quick-start prompt; Route SDK only has a skill for operating apps, and a correct user-owned form needs three things the builder must remember | Design doc 012: `useCapabilityForm`, `check-surfaces`, docs in the package, `route-sdk-build` skill, dev warnings. Plan 003 Step 15, after the review | todo (Step 15) |

## Session 3: the Nuxt example, live

Verified in the browser (2026-11-30), as an agent through `window.routeSdk`: detection; discovery modes and `output` per entry; grant dialog on the first call, out of reach of the bridge (`act press Approve` fails: the dialog is not a UI SDK component); query and shared action after approval, with the live greeting updating; user-owned handoff opening the modal empty, the agent's `setValue` on its fields `ignored`, the agent's press turned into `handoff.requested`; the person's submit closing the handoff; `resume` giving `sessionsRevoked` only; no password in any stored event (`redacted: ["current", "next"]`); confirm handoff pre-filled from the draft, its output hidden from the agent by default.

| # | Topic | Finding | Decision | Status |
|---|---|---|---|---|
| 3.1 | Grant dialog: handoff capabilities | An agent needs a grant even to *ask* for a user-owned action; the dialog lists `account.change-password` like any other scope, reading as "let the agent change my password" | Show handoff capabilities apart ("can ask you to: …"), or don't require a grant to request a handoff | todo |
| 3.2 | Grant dialog: globs | `account.*` is one checkbox with every description run together; the person can't untick one capability | One checkbox per capability the glob covers | todo |
| 3.3 | Grant dialog: defaults and customization | The default dialog is plain DOM with minimal styling. `connect` (a function) customizes it in `@route-sdk/client`, but the Nuxt module can't pass it (runtime config carries plain values only), nor can the other adapters' module-level setups | Better default UI; a customization hook in every adapter (Nuxt: a component or app config, e.g. a Nuxt UI modal) | todo |
| 3.4 | Stale `opened.components` after a draft | `act` returns the surface's components before `useHandoffDraft` applies the draft, so the agent is told its proposal wasn't filled; the skill tells agents to rely on it | `open()` waits for a pending draft to be applied (or reports `draft: "applied" | "pending"`) | todo (Session 5) |
| 3.5 | Example forms in a modal | On success the form shows a message but can't close its modal; the person must close it (`PasswordChangeForm.vue:39-42`, notifications form too) | Forms emit `done`; the modal opener closes on it. Disable submit while pending and after success: the person saved twice because the modal stayed open (two calls recorded) | todo (example) |
| 3.6 | DevTools custom tab API | `addCustomTab is deprecated` (NDT_DEP_0005) at `nuxt dev` | Move to `onDevtoolsReady((ctx) => ctx.docks.register(...))` | todo |
| 3.7 | Demo context without a cookie | `route-context.ts` makes every cookieless caller the same authenticated `demo-anonymous` user | Demo only; mark the shared fallback clearly or refuse without a session | open |
| 3.8 | Inspector tab needs DevTools installed | Nuxt no longer ships `@nuxt/devtools` by default: the browser's install request was refused ("no terminal can confirm it"), so the Route SDK tab didn't exist until `pnpm add -D @nuxt/devtools`. The docs don't say so | Document it in the Nuxt and inspector pages; the inspector stays reachable at `/_route/inspector` without DevTools. Example now lists `@nuxt/devtools` (knip ignore added) | todo (docs). Also document the DevTools authorization code: it is printed only in the server console, which an agent's or Orca's background shell hides |
| 3.9 | Inspector list never refreshes | The list loaded once (`inspector/src/page.ts:353`); DevTools keeps the panel loaded, so it stayed empty while workflows were recorded | Refresh the first page every 3 s while visible, and at once when shown again | done |
| 3.10 | Closing a handoff surface is silent | An outside click (e.g. into DevTools) closed the password modal; the agent still believed it open (`open()` said "opened") and the handoff stayed pending | Emit `handoff.dismissed` when an opened surface unmounts without the call; handoff modals shouldn't close on an outside click | todo (Session 5) |
| 3.11 | Expected 403 on every protected submit | With grants on, a person's call to a user-owned or `confirm` action first gets `403 ticket_required`, then the client takes a ticket and retries: a red 403 in the console each time, and an extra round trip | The client takes the ticket first when the manifest says the call needs one; keep the retry as a fallback | todo (Session 5) |
