# Review log

A guided review of everything built so far, started 2026-11-26. One entry per decision.
Status: `done` (applied), `todo` (decided, not applied), `open` (to verify in a later session).

## Session 0: doc 001 (architecture decisions)

| # | Topic | Finding | Decision | Status |
|---|---|---|---|---|
| 0.1 | §2 primitives | `bind()`, `handoff()`, `defineTest()` named as primitives; code has `surfaces` field, `wf.handoff()`, `createRouteTest()` | Update the doc to match the code | done |
| 0.2 | §4 versioning | Doc promised serving several versions in a deprecation window; server runs highest version only (`packages/server/src/index.ts:161-165`) | Drop the promise; listed in 003 Deferred | done |
| 0.3 | §5 grants | Without grants, `Route-Actor` is self-declared: an agent can claim `user` and skip a handoff | Server refuses to start with user-owned capabilities, no grants and `NODE_ENV=production`, unless the app explicitly opts out | todo (Session 4) |
| 0.4 | §3 surfaces | Does a server surface id with no client opener and no `href` warn? Is "scoped by difference" fooled by unrelated mounts (toasts)? | Verify | open (Session 5) |

## Session 1: core `authorize`

| # | Topic | Finding | Decision | Status |
|---|---|---|---|---|
| 1.1 | Test coverage | Ordering edge cases untested: `system` before permission, `confirm` on an agent-owned action, `user-owned` winning over `confirm` | Add the three tests (`af60bd0`) | done |
| 1.2 | `owner: "agent"` | Denying a human what an agent may do looks backwards; nothing in the code uses it outside tests | Keep it: it costs nothing and protects records that must come from the agent. Rationale in 001 §6 | done |
