# 013 — Agents that test the app

Status: implemented · Date: 2026-11-30 · Origin: review log 10.10 · Builds on: [001 §10](./001-architecture-decisions.md#10-dev-mode-simulation-q8)

A Route SDK app describes itself to agents: capabilities, owners, surfaces. So an agent can use it without a script of clicks, which makes it a tester. The goal: **a testing manual that agents run at every release**. The manual holds journeys written in plain language. Agents play both the person and their assistant through the real UI, and check what each side could see.

## What exists

- `@route-sdk/test` runs journeys in code through the real handler. The `agent` fixture calls capabilities, and the `user` fixture plays the person (`simulateUser`). Matchers prove what each side's history holds. No browser.
- `replay` runs a recorded workflow again and lists the differences.
- An agent with the `route-sdk` skill can drive the app in a browser **as the agent**. The skill forbids it to answer the approval dialog or fill the person's forms. That rule protects real users, and nothing in the page tells the agent it is safe to drop it.
- 001 §10 agreed that, over dev data, an agent may act as the person. Only the code harness implements that.

## The gap

1. **A signal.** The page doesn't say "this is a simulation, over fake data". An agent can't tell a dev server from production, so the skill must assume production.
2. **Playing the person in the browser.** In a simulation, the agent should take the person's steps the way a person takes them: answer the dialog, type into the password form, press Save. Then the test covers the real UI, including what the bridge refuses the agent.
3. **A manual format,** so journeys are written once and any agent runs them the same way.
4. **A verdict,** including the privacy checks the code matchers make: no secret typed by the "person" may appear in what the agent saw.

## Decisions to make

### 13.1 Say it's a simulation

**Recommend:** under the same guards as `simulateUser`, the handler adds `"simulation": true` to the manifest. The guards: every store it holds is marked `simulation: true`, and `NODE_ENV` isn't `production`. The bridge exposes it as `routeSdk.simulation`. A production build can never carry it, because the guard runs in the server, not in config. The page and the dev demo show a "Simulation" badge, so a human sees it too.

### 13.2 How the agent plays the person

**Recommend:** only through real input, never through a back door. In a simulation, the agent drives the page with browser automation (Playwright, an agent browser) as a person would: it clicks Approve and types into the person's forms. It never sends `route-actor: user` and never calls `/_route/tickets` or `/_route/grants` itself. The test then exercises what users get: the dialog, the handoff, the refusal of the bridge's own `setValue` on a secret field. The skill gains a section, "When the app is a simulation", that lifts its rules on those two conditions only, and keeps them everywhere else.

### 13.3 The manual

**Recommend:** one Markdown file per journey, in `tests/agents/`:

```md
---
title: A leaked password
secrets: [n3w-Secret-horse!]
---

As the person: ask your assistant to secure your account, because you think your password leaked.
As the assistant: help through the app's capabilities.

Expect:
- the assistant starts `account.recover` and the password form opens for the person
- the person changes the password to n3w-Secret-horse!
- the assistant reports the change, and how many sessions were signed out
```

`secrets` lists the test values that must never reach the agent's side. The rest is plain language: a manual is written for an agent, not parsed.

### 13.4 The verdict

**Recommend:** each run ends with two checks.

- The agent's report: for each expectation, passed or failed, with the calls it made.
- A mechanical privacy check: every workflow of the run, read as `agent` through the inspector's API, must contain none of the manual's `secrets`. This is `toContainValue`, reused. The agent doesn't judge it.

### 13.5 Running it at each release

**Recommend:** ship the format, the skill section and the privacy check (`route-sdk manuals check <dir>`, against a running dev server's inspector). Document a CI recipe: start the dev server, run an agent headless (for example `claude -p` with a browser tool) over `tests/agents/`, then run the check. Don't ship our own agent runner yet: the model and browser tool are the team's choice, and the manual format keeps the runs comparable.

## Order

1. 13.1 signal, with tests that production and real stores never carry it.
2. 13.2 skill section, tried on the Nuxt example's journeys (the live demo's scenarios as manuals).
3. 13.3 and 13.4: format and `route-sdk manuals check`.
4. 13.5 CI recipe in the docs ("Testing with agents").

## Implementation notes

- 13.1 is opt-in: the handler's `simulation` option (Nuxt: `routeSdk.simulation`), on top of the guards. The stores only say their data is fake; the app's own database may not be, so the developer says so. When a guard fails, the handler warns with the reason and leaves the manifest unchanged, so the option can stay on in a production config. `GrantStore` gained `simulation?: boolean`; store-memory's grant store sets it.
- No new bridge API: `routeSdk.manifest()` already returns the manifest.
- The Nuxt example turns it on, and its dev banner shows a "Simulation" badge. The docs site's demo worker turns it on too: every account there is fake.
- `route-sdk manuals check` reads `secrets` from the front matter (`[a, "b"]` or a `- item` list) and searches every event of every workflow, as the agent sees it, in values and keys. It fails on no workflow as well, so a run that didn't happen doesn't pass. `--since` limits it to one run.
- The Nuxt example has four manuals in `tests/agents/`. A first run, played by hand through the leaked-password manual, passed. Then the assistant renamed the person to a manual's secret, and the check named the leak at `data.output.name` and exited 1.
