# 012 — Building with agents

Status: accepted, not started · Date: 2026-11-29 · Plan: [003 Step 15](./003-remaining-work-plan.md#step-15--building-with-agents) · Origin: review log 2.7

UI SDK is built for two kinds of agents: agents that **operate** a page (`snapshot`, `act`, WebMCP), and coding agents that **build** with it. For the second kind it ships its docs inside the npm package (`@ui-sdk/vue/docs/llms.txt`), a skill for building (`npx skills add vercel-labs/ui --skill ui-sdk`), and a quick-start prompt that adds a note to `AGENTS.md`.

Route SDK so far serves only the first kind. `skills/route-sdk` teaches an agent to *use* an app. Every package publishes `dist` only. A coding agent learns how to build a correct user-owned form from the docs site, if it reads it.

The review found what that costs. A correct user-owned form needs three separate things: the press's `source` passed to `run()`, agent changes cancelled on its fields, and `data-agent-confirm` on its button. Forgetting the first let an agent's press run a user-owned action as the person. 2.7 made that one fail safe, but only for calls made while the agent's steps are still running: a handler that awaits before calling `run()` falls back to `user`.

## Principle

**An agent that writes the obvious code gets the safe behavior. When it gets something wrong, a check tells it what to fix.**

Docs alone don't meet this: agents skim. The layers below are in order of how much they guarantee, and that is also the build order, except layer 2, which grows over time.

## 1. Safe by construction: one composable per form

Replace the three things to remember with one call that reads the capability's policy from the manifest, so the UI can't disagree with the server:

```ts
const form = useCapabilityForm("account.change-password")

// form.field("current") → props for a UI SDK field: cancels agent changes when the capability is user-owned or the
//   field is secret, and marks secret fields with data-agent-secret
// form.submit → props for the submit Button: passes the press's source (with withSource across awaits), and sets
//   data-agent-confirm when the capability is user-owned or confirm
// form.values, form.pending, form.result, form.error → as useCapability
// form.draft(apply) → useHandoffDraft for this capability
```

- One per adapter: `useCapabilityForm` (Vue, React, Solid), `capabilityForm` (Svelte, web).
- Built on `useCapability` and `useHandoffDraft`; those stay for anything that isn't a form.
- With typed capabilities (review log 2.8), `form.field()` takes only the input's keys.
- Open question: whether it renders nothing (props only, like UI SDK's parts) or ships unstyled wrapper components. Props only matches UI SDK; decide when building.

## 2. Mistakes are loud during development

Dev-only console warnings that name the capability and say what to change, as the one 2.7 added does. Candidates, to confirm while reviewing the client (Session 5):

- An agent's change to a field inside the surface of a user-owned capability was not cancelled.
- A secret field rendered without `data-agent-secret`.
- A capability names a surface id that no `useSurface` registers and that has no `href` (review log 0.4).
- An action that needs the person was called with `source: "programmatic"`, a sign that `withSource` is missing after an `await`.

Warnings are deduplicated per capability and never print values.

## 3. A check the agent can run: `check-surfaces`

A scenario in `@route-sdk/test`, also exposed as `route-sdk check-surfaces`. For each user-owned or `confirm` action:

1. Open its surface with `agent.open()`.
2. As the simulated agent, try to fill every field and press submit.
3. Assert: a handoff came back, the handler didn't run, no secret field took the agent's value, and nothing secret reached the agent's projection.

A coding agent runs it after building a form and gets a pass or fail with the reason. With `route-sdk validate` (010), which checks the capabilities, it closes the loop that docs leave open: `validate` checks the server side, `check-surfaces` the UI side. UI SDK has no equivalent; this is where Route SDK can be ahead.

It needs a browser. Run it in the app's existing test setup (happy-dom or a real browser through Vitest browser mode), not a new runner. How it mounts a surface outside the app's router is the main design question.

## 4. Docs in the package

- Each adapter package publishes `docs/` next to `dist/`: an `llms.txt` index and one Markdown page per topic, generated from `apps/docs/content` at build time, so the shipped docs match the release and can't drift.
- The getting-started page gets a "copy this prompt into your agent" block, as UI SDK's does. It installs the packages, adds the Nuxt module, writes an `AGENTS.md` note ("before building with Route SDK, read `node_modules/@route-sdk/<adapter>/docs/llms.txt`; run `route-sdk validate` and `check-surfaces` before you're done"), and installs the build skill.

## 5. A skill for building: `route-sdk-build`

A second skill next to `skills/route-sdk`, which stays the skill for operating apps. Short, and pointing to the docs in the package rather than repeating them:

- Choosing `owner`: `user` by default; `shared` when an agent may do it alone; `confirm` when it may, after the person approves; `agent` and `system` rarely.
- Secret input and output fields, top-level only; `listed: false` for admin tools.
- Surfaces: one per user-owned action; `useCapabilityForm` for forms.
- Finishing checklist: `route-sdk validate --strict` and `check-surfaces` pass; no Route SDK warning in the dev console.

## Order

| Layer | Depends on | Effort |
| --- | --- | --- |
| 1. `useCapabilityForm` | Session 5 (client internals); 2.8 for types (optional) | Medium, × 5 adapters |
| 3. `check-surfaces` | Layer 1 (it tests what layer 1 builds), `@route-sdk/test` | Medium |
| 4. Docs in the package | Docs site content reviewed (Session 10, done; the docs drift test guards API names) | Small |
| 5. Build skill | Layers 1, 3, 4 exist to point to | Small |
| 2. Dev warnings | Grows with each layer | Small, ongoing |
