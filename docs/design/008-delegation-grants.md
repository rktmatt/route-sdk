# 008 — Delegation grants

Status: done · Date: 2026-11-26 · Updated: 2026-11-30 (review 4.15–4.20, 5.2, 5.7–5.9, 7.5, 7.6, 9.5) · Plan: [003 Step 9](./003-remaining-work-plan.md#step-9--delegation-grants)

001 §6 says an in-page agent inherits the person's session, and that the actor is self-declared until grants exist. A grant fixes the first: the person approves an agent once, for some capabilities and for a while. Tickets narrow the second.

## Decision gate

The maintainer chose the recommended option for each question.

| Question | Decision |
| --- | --- |
| Approval surface | A built-in connect modal, which an app may replace. |
| Scopes and expiry | The capability ids or globs the agent asks for, which the person may narrow. Bound to the session. 8 hours by default, at most 30 days (both set by the app). |
| Default | Once the app configures grants, agent calls without one are refused. Without that configuration, nothing changes, except in production: with `NODE_ENV=production`, the handler refuses to start without grants while an action needs the person (user-owned or `confirm`), since an in-page agent could otherwise claim to be the person. `grants: false` opts out. |
| `Route-Actor: user` | A person's call that an agent couldn't make directly needs a one-time ticket. |

## Grants

A grant is `{ id, userId, sessionId, binding?, agent: { name }, scopes, createdAt, expiresAt, revokedAt? }`. `binding` is `"session"` unless it is `"user"`, for agents outside the page ([011](./011-mcp-adapter.md)). Its token is `rsdk_grant_` and 32 random bytes, sent as `Route-Grant`. The prefix lets secret scanners spot a leaked token; tokens minted without it still work, since the server looks a token up by its hash. The server stores only the token's SHA-256.

**Scopes.** A scope is a capability id (`account.update-profile`), a prefix glob (`account.*`, any id starting `account.`), or `*`. A grant covers a capability when one of its scopes matches the id. `*` is stored as the ids that exist when the person approves, so a grant never grows to cover capabilities added later; a prefix glob keeps matching new ids under its prefix.

**Evaluation.** On every agent call, the server checks the grant:

1. A grant is required for `act`, `query`, `live`, and the workflow event stream.
2. The grant's token must be known, not revoked, and not expired.
3. Its `userId` and `sessionId` must equal the request's principal. A sign-out, or a new session, ends every grant of the old session.
4. One of its scopes must match the capability. For the workflow stream, and for a call that continues a workflow, the capability is the workflow's first one (review log 0.10): the agent's projection hides what it may not see, but a scope also limits which of the person's workflows it may read at all.

Open streams follow the grant: a live query re-checks it on each run, and a workflow stream before each new event. A revoke through the server closes them at once (review 4.20).

Then `authorize` runs as before, as the agent. The result is grant ∩ the user's permissions: the grant never adds a permission. The principal carries the grant (`principal.grant`), so a `permission` function can look at it.

**Responses.**

| Case | Status | `error.code` |
| --- | --- | --- |
| No `Route-Grant` | 401 | `grant_required` |
| Unknown, expired, revoked, or another session's grant | 401 | `grant_invalid` |
| Valid, but no scope matches the capability | 403 | `grant_scope` |

The first two carry `error.grant = { defaultTtlMs, maxTtlMs }`, so the client can ask without a round trip.

**Discovery.** It needs no grant. With grants on, each entry gets `granted: boolean`, so an agent can see what to ask for.

**Events.** An agent call is recorded as `actor: { kind: "agent", id: <grant id>, onBehalfOf: <user id> }`. That finishes 006's note: agents now have an identity in the history.

## Tickets

The server can't tell the person's call from an in-page script's: they share the cookie. Tickets make the difference explicit, and auditable.

- A `user` call needs a ticket when the same call by an agent would not run directly: `authorize` as the agent returns a handoff, or refuses because the capability isn't the agent's. This covers user-owned and `confirm` actions. Queries are not covered: the person's pages read as `user` all the time.
- `POST {base}/tickets` with `{ capability }`, as `user`, returns `{ ticket, expiresAt }`. A ticket is single-use, bound to the session and the capability, and expires after 2 minutes.
- The call sends it as `Route-Ticket`. Without one, the server answers `403 ticket_required`. The client's `runtime.call` (app code, never the agent object) takes a ticket up front for an action the manifest marks `owner: "user"` or `confirm`, and for any other call refused with `ticket_required` takes one and retries once, so app code doesn't change. If `/tickets` answers 404, the server has no grants and the client stops taking tickets up front (review 5.2).
- Approving a grant needs a ticket for the reserved id `route.grant`.

This applies whenever grants are on, not only once a session holds a grant. The decision gate tied tickets to sessions that hold a grant. Without one, an agent could simply not ask for a grant and claim `user`. That would make grants optional for exactly the agents they exist to stop.

**What this does and doesn't stop.**

- It stops an agent from skipping a handoff by setting a header. Agents through the bridge or WebMCP can't get a ticket: those APIs never ask for one.
- It does not stop code that runs in the page and imitates the client. Such code can ask for a ticket, as it can drive the surface. That limit is stated in the README's security model and the documentation site's security page. Against hostile page code, the app needs a step outside the page, such as a passkey or a re-entered password.

## Endpoints

| Endpoint | Actor | Does |
| --- | --- | --- |
| `POST {base}/tickets` | user | One ticket for `{ capability }`. |
| `POST {base}/grants` | user + ticket `route.grant` | Mint a grant from `{ agent: { name }, scopes, ttlMs? }`. Returns `{ token, grant }`. The token is returned only here. |
| `GET {base}/grants` | user | The user's grants that are still active, in every session, without tokens. |
| `DELETE {base}/grants/{id}` | user, or the agent holding it | Revoke one of the user's grants. Revoking only takes power away, so it needs no ticket. An agent sends the grant in `Route-Grant` and may revoke only that one: in-page agents share the cookie, and an agent outside the page has none (review 4.15). |

`ttlMs` defaults to the app's `defaultTtlMs` and is clamped to `maxTtlMs`. Scopes must match at least one capability that isn't system-owned.

## Storage

`GrantStore` is a contract like `ExecutionStore`:

- version 2, which added `revokeAll(userId, at)`, returning the ids it revoked (review 7.5);
- implementations in `store-memory` and `store-sql` (migration 2);
- tests in `store-conformance` (`runGrantStoreConformance`).

It holds grants and tickets. `takeTicket` deletes the ticket in the same step as reading it, so a ticket works once across every server instance. The bundled stores purge expired tickets, and grants 30 days after they end (`retainEndedGrantsMs`): events name agents by grant id, so an ended grant stays a while (review 7.6).

`handle.revokeGrants(userId)` (Nuxt: `revokeRouteGrants(event, userId)`) revokes all of a user's grants through `revokeAll` and publishes `grant.revoked` for each, so their streams end at once.

```ts
createRouteHandler({ capabilities, context, store, grants: { store: grantStore } })
```

`context` must return `principal.sessionId`. Without one, minting a grant fails with `400 no_session`.

In Nuxt, `server/route-grants.ts` default-exports the grant store, or `{ store, defaultTtlMs, maxTtlMs }`.

## Client

- The agent object gains `connect({ name?, scopes, ttlMs? })` and `disconnect()`.
  - `act` and `query` handle the grant codes themselves. On `grant_required` or `grant_invalid`, they connect with the capability's id as the scope. On `grant_scope`, they connect again with the scopes held so far plus this capability. If the person approves, the call is retried once. If not, the call returns `grant_denied`.
  - When the manifest says grants are on (`grants: { defaultTtlMs, maxTtlMs }`, added 2026-12-07), they ask before calling instead, for a listed capability the held grant doesn't cover, so the first call isn't refused with a 401 or 403 in the console. The refusal path stays for unlisted capabilities and grants the server no longer knows.
- `connect` opens the connect surface. The default is a `<dialog>` the client draws itself, inside `data-agent-confirm`, so UI SDK steps can't press it.
  - The dialog shows the agent's name and each scope with the capabilities it matches. The person can untick scopes.
  - It offers expiries up to the maximum, with the default preselected, and Approve and Deny buttons.
  - It refuses, as a Deny, when the page is framed by another origin: that origin could lay its page over the dialog and trick the person into approving (clickjacking). It checks every ancestor where the browser lists them (`location.ancestorOrigins`), else the top frame's origin. Framing in general stays the app's call, with `frame-ancestors`.
  - An app replaces it with the `connect` runtime option: `(request) => Promise<{ scopes, ttlMs } | null>`.
- The token is kept in `localStorage` (`route-sdk:grant:{basePath}`), so every tab and every reload uses it. It is bound to the session anyway. It is dropped on `grant_invalid`.
- Scopes the person refused or unticked aren't asked for again in that page for 10 minutes: a call that needs only those returns `grant_denied` without a dialog (review 5.8).
- `runtime.grants.list()` and `runtime.grants.revoke(id)` back a "connected agents" settings section.
- The page holds one grant, shared by its tabs, so it approves the page's agent, whichever script calls the bridge (review 5.9).
- WebMCP tools go through the agent object, so they get the same flow. The agent's name is the runtime's `agentName` option, `"Browser agent"` by default: nothing tells the page which agent is calling. A name the agent gives itself is shown as a claim; a function `agentName` overrides it (review 5.7). There is no server hook to verify a name: nothing in a request says which agent sent it, and a user-bound grant's name is the one the person typed (review 9.5).

## Not in this step

- Grants for agents outside the page, which have no cookie. The session binding suits in-page agents only. Step 14 added user-bound grants for the MCP adapter: see [011](./011-mcp-adapter.md).
- Anomaly alerts and an admin view of every user's grants. Those are hosted-control-plane work (001 §14).
