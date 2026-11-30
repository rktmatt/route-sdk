---
name: route-sdk
description: >-
  Use a web app through its Route SDK capabilities and UI SDK components instead of clicking
  through pages. Use whenever you open, test, or do a task in a web page in a browser you can
  run JavaScript in (Orca's built-in browser, Chrome automation, Playwright), before reading
  the page's accessibility tree or clicking links. Also use to integration-test what an app
  lets agents do.
---

# Route SDK: use the app's capabilities first

A Route SDK app tells agents what it can do. Check for that the first time a page loads, before
you snapshot the page or click anything. Navigating by clicking is the slow path and the fallback.

## 1. Detect it, once per origin

Run this in the page (Orca: `orca eval --page <id> --expression '…' --json`):

```js
;({
  manifest: document.querySelector('link[rel="agent-capabilities"]')?.href ?? null,
  bridge: typeof window.routeSdk === "object",
  webmcp: typeof document.modelContext === "object",
})
```

- `bridge: true`: use `window.routeSdk` (below). It runs as you, the agent, with the user's session.
- Only `manifest`: fetch it to learn the capabilities. Use the page's own UI for actions.
- Neither: this is not a Route SDK app. Use the browser normally.

If your own browser lists the site's WebMCP tools (named by capability id with `.` as `_`, such as `account_update-profile`, plus `route_open`), you may call them directly. They behave like `routeSdk.act` and `routeSdk.query`.

Outside a browser, a site may offer an MCP server (`@route-sdk/mcp`) instead. It needs a grant the person creates in the app and gives you as a bearer token: never ask for their password. Its tools are the same capabilities. A handoff returns a `url` to give the person, and `route_resume({ workflowId })` tells you when they have finished.

An accessibility snapshot never shows `<head>`, so you will not see the link there. Run the check.

## 2. Find what you need

```js
await routeSdk.discover("password") // filtered to what this user may do, with how a call is handled
```

Each entry has `id`, `kind` (`query` | `action`), `description`, `inputSchema` (JSON Schema),
`secretFields`, `surfaces` and, for you, `mode`:

| `mode`    | Meaning                                                                           |
| --------- | --------------------------------------------------------------------------------- |
| `execute` | You can do it in one call. No page needed.                                        |
| `handoff` | Only the user can finish it. Your call opens the right page and hands it to them. |

`available: false` with a `reason` means this user can't do it at all. Say so; don't look for another way.

## 3. Do it

```js
await routeSdk.query({ capability: "account.profile" }) // read data, no page load
// Entries with `live: true` can be watched; leave the loop (or call close()) when done:
for await (const r of routeSdk.query({ capability: "account.profile", live: true })) {
  /* … */ break
}
await routeSdk.act({ capability: "account.update-profile", input: { name: "Ada" } })
```

`act` returns `{ status: "ok", output }`, `{ status: "error", error }` or
`{ status: "handoff", reason, opened }`. On a handoff the app has navigated to the surface and
`opened.components` lists the UI SDK components there, with refs and the actions each takes.

A handoff may carry a `workflowId`. Entries with `workflow: true` are workflows: one `act` runs several steps, and stops with a handoff when a step needs the user. You don't need to do anything with the id: the user's own submit closes the handoff. To know when they're done,
even after a reload, follow it:

```js
const wf = await routeSdk.resume({ workflowId })
while (wf.state.status === "waiting" || wf.state.status === "running") await wf.changed()
wf.close() // wf.state.status is "completed" or "failed"; wf.state.output is what you may see of the result
```

Then tell the user what happened and suggest a sensible next step.

Send the input you want even when `discover` says `mode: "handoff"`. A surface that supports it
pre-fills its form with your non-secret values, so the user only checks them and saves. Then read
`opened.components` to see what was filled before setting anything with steps.

## 4. Continue on an opened surface with UI SDK steps

```js
await routeSdk.act({
  steps: [
    { ref: "Security alerts", action: "setChecked", args: [false] },
    { ref: "Activity digest", action: "setValue", args: ["Daily"] },
  ],
})
```

Refs are labels or `cN` refs from `opened.components` / `routeSdk.snapshot()`. Check the result:

- `ok: false`: a step failed. `error.message` says why.
- `ignored`: `set…` steps whose value didn't take, because the page canceled the change. Nothing happened for those. A step that sets a value the field already holds is not ignored.
- `events` containing `handoff.requested`: your press needs the user.
- A component with `confirm` text: you may fill it, but the user must press it.

## Handoffs: stop and tell the user

`reason: "user-owned"` (like a password change) or `"confirm"` means the user must finish.
Tell them what's open and what's left. **Never get around a handoff**: don't type into the
fields with raw keyboard or `fill` commands, don't click the submit button as a mouse, and
don't call the HTTP endpoints yourself. Fields listed in `secretFields` are never yours to fill.
The one exception is a simulation you were asked to test: see below.

## Grants: the user approves you once

Some apps ask the user before an agent may act: your first `act` or `query` opens an
"act for you?" dialog, and the call waits for their answer. Tell the user what you asked for and
why. Ask up front with `connect({ scopes: ["account.*"] })` if you know what you need. Then:

- `grant_denied`: the user said no. Stop, and don't ask again unless they tell you to.
- Discovery entries with `granted: false` are outside your grant: using one asks the user again.
- **Never answer the dialog yourself**, never call `/_route/tickets` or `/_route/grants`, and
  never send `route-actor: user`. Those are the user's, and the app records them. The one
  exception, answering the dialog, is a simulation you were asked to test: see below.

## Simulations: playing the person, to test the app

An app may say it is a simulation: its manifest has `"simulation": true`. The server says so only
outside production, over stores that hold fake data. Check it yourself:

```js
;(await window.routeSdk.manifest()).simulation === true
```

When it is, **and** the developer asked you to test the app (a request to test, or a testing
manual), you play two roles:

- **The assistant**: everything above, through `window.routeSdk`.
- **The person**: the page, the way a person uses it, with your browser tool's real clicks and
  typing. Answer the approval dialog, fill the forms a handoff opened for the person, secret
  fields included, and press their buttons.

Even then: play the person only through the page, never with `route-actor: user` or by calling
`/_route/tickets` or `/_route/grants`, so the test goes through what real people get. Type only the
test values you were given, never a real credential. Without `simulation`, or without being
asked to test, the rules above stand.

### Testing manuals

A project may keep journeys to test in `tests/agents/*.md`: a front matter with `title` and
`secrets` (test values that must never reach the assistant's side), then the journey and what to
expect, in plain language. Run each in a fresh page, playing both roles. For each expectation,
report passed or failed, with the capabilities you called and how each ended. Then run the
mechanical check, with the inspector link the dev server printed:

```bash
route-sdk manuals check tests/agents --inspector "http://localhost:3000/_route/inspector?token=…"
```

It fails when any manual's secret appears in what the assistant's side of any workflow holds.
Report its result as is: it is the verdict on privacy, not yours.

## Testing an app you are building

To prove what agents may do in an app whose code you have, prefer `@route-sdk/test` over a
browser: `createRouteTest({ capabilities, ctx })` runs each scenario through the real handler,
with a simulated user and `toContainValue` to show secrets never reach the agent's history. Use
the browser for what only the page shows (forms, redaction in the DOM). To read what a workflow
recorded in a Nuxt app under `nuxt dev`, open `/_route/inspector` (or fetch its JSON API under
`/_route/inspector/api/workflows`): it is local and read-only.

To add capabilities to an app that has none, run `route-sdk discover`: it drafts one closed
capability per route, which the server ignores until `draft: true` is deleted. Fill in each
handler, review owner, permission and secret fields with the developer, then run
`route-sdk validate` before deleting the flag. Never delete `draft: true` on your own.

## Report

Say which capabilities you used and how each ended (`ok`, `handoff`, `error`). In a dev
build the app shows an "Agent activity" card that logs the same calls; it's for the human.
