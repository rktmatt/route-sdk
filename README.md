# Route SDK

Make websites natively operable by humans and AI agents: expose business capabilities as discoverable, executable primitives, bound to the UI that presents them.

Route SDK builds on [UI SDK](https://ui-sdk.dev) (Vercel Labs). It is an independent project, not affiliated with Vercel.

> Status: proof of concept. Phase 1 works end to end in the Nuxt example; APIs will change. Read the [security model](#security-model) and [POC limitations](#poc-limitations) before relying on it.

```ts
// What an agent does on a site that uses Route SDK
await routeSdk.discover("password")
// → account.change-password: the person's alone, handed off

await routeSdk.act({ capability: "account.update-profile", input: { name: "Ada" } })
// → ok. One call, no page, no clicking.

await routeSdk.act({ capability: "account.change-password" })
// → handoff. The form opens for the person; the agent can't fill or submit it.
```

Try it in the [live demo](https://route-sdk.js.org/demo), or call `window.routeSdk.discover()` from its console. Read the [documentation](https://route-sdk.js.org/docs/getting-started/introduction), or [add it to your app](#get-started).

## Why not just an API, or MCP?

An API or MCP server tells an agent what it can call. Route SDK starts from the same kind of definition (a name, a schema, a permission) and adds what an agent acting for a person in your app also needs:

- **An owner.** Some steps are the person's alone (a password, a payment), some need their confirmation. The agent gets a handoff instead of a refusal or a silent success.
- **A surface.** Each capability points at the screen that presents it, so a handoff opens the right form, pre-filled with the agent's draft where that is allowed.
- **The person's session.** In the page, the agent acts within the person's own sign-in and permissions, under a grant they approved, and every call is recorded.

The same definitions are also served over HTTP, as an MCP server, and as WebMCP tools.

## Ways agents use it today

Agents don't discover Route SDK on their own yet. Today it works best where the agent is set up for it:

1. **Your own in-app assistant.** You build the agent, so it gets your capabilities directly as its tools: no discovery, no skill, and its name is set by your app. Handoffs open next to the chat: the agent prepares, the person confirms. The [live demo](https://route-sdk.js.org/demo)'s agent panel works this way, with a scripted agent in place of a model.
2. **Agents with a browser they can script.** Any agent that can run JavaScript in the page calls `window.routeSdk`: discover, query, act. Give it the [`route-sdk` skill](skills/route-sdk/SKILL.md) so it knows to look. Tested with Orca's built-in browser and Playwright.
3. **Agents outside the page, over MCP.** [`@route-sdk/mcp`](packages/mcp) serves the same capabilities to MCP clients (Claude Desktop, Claude Code, Cursor) with a grant the person creates in your app. No browser needed. A handoff returns a link for the person to open, and the agent follows the workflow with `route_resume`.

Next, with no setup at all: once browsers ship [WebMCP](https://webmachinelearning.github.io/webmcp/), their built-in agent finds the capabilities by itself. Route SDK already registers them (`webmcp: true`), but that is untested in a real WebMCP browser.

## Get started

With Nuxt:

```sh
pnpm add @route-sdk/nuxt @route-sdk/core @ui-sdk/vue @ui-sdk/core zod
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({ modules: ["@route-sdk/nuxt"], routeSdk: { exposeOnWindow: true } })
```

```ts
// server/capabilities/update-profile.ts
import { defineAction } from "@route-sdk/core"
import { z } from "zod"

export default defineAction({
  id: "account.update-profile",
  description: "Change the signed-in user's display name or timezone.",
  input: z.object({ name: z.string().min(1).max(60).optional(), timezone: z.string().optional() }),
  owner: "shared", // an agent may do it for the person, in one call
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "profile-form", kind: "page", href: "/settings/profile" }],
  handler: (input, { principal }) => users.update(principal.userId!, input), // your existing code
})
```

Then tell it who is signed in, and mark the form with `data-surface="profile-form"`. The [installation guide](https://route-sdk.js.org/docs/getting-started/installation) covers these steps for Nuxt, Next.js, SvelteKit, React, Vue, Solid and plain web components.

## Packages

The core is framework-agnostic. Each framework adapter is a thin binding over it (50 to 250 lines), and `@route-sdk/nuxt` is the reference one.

| Package                        | Purpose                                                            |
| ------------------------------ | ------------------------------------------------------------------ |
| `@route-sdk/core`              | `defineQuery`, `defineAction`, policy types, manifest builder      |
| `@route-sdk/server`            | Fetch-standard handler for the manifest and capability endpoints   |
| `@route-sdk/client`            | Browser bridge: `discover`, `open`, `act`, wrapping UI SDK's agent |
| `@route-sdk/vue`               | `useCapability`, `useHandoffDraft`, `useSurface`, `useRouteAgent`  |
| `@route-sdk/nuxt`              | Nuxt module wiring server, client and router                       |
| `@route-sdk/react`             | `<RouteSdkProvider>` and the same hooks for React 19               |
| `@route-sdk/next`              | App Router route handlers / `proxy.ts`, router-wired provider      |
| `@route-sdk/hono`              | Hono middleware: the server handler, with Hono's context           |
| `@route-sdk/mcp`               | MCP server for agents outside the page, with a user-bound grant    |
| `@route-sdk/svelte`            | Svelte 5 helpers, and a SvelteKit `handle` (`/kit`)                |
| `@route-sdk/solid`             | `<RouteSdkProvider>` and primitives for Solid 2                    |
| `@route-sdk/web`               | `<route-surface>` custom element and plain functions, no framework |
| `@route-sdk/store-memory`      | In-memory execution store for development and tests                |
| `@route-sdk/store-sql`         | Postgres execution store for production, through postgres.js       |
| `@route-sdk/store-conformance` | Test suite every execution store adapter runs                      |
| `@route-sdk/test`              | Scenario tests: simulated users, privacy matchers, replay          |
| `@route-sdk/cli`               | `route-sdk discover`, `validate` (a CI gate) and `inspect`         |
| `@route-sdk/inspector`         | Local, read-only execution inspector (a Nuxt DevTools tab in dev)  |

`examples/nuxt-account` is the Phase 1 demo app (Nuxt + Nuxt UI). The same account app exists for every adapter, sharing its capabilities, demo store and styles through `examples/account-shared`:

| Example                   | Run               | Port | Shows                                                                            |
| ------------------------- | ----------------- | ---- | -------------------------------------------------------------------------------- |
| `examples/react-account`  | `pnpm dev:react`  | 5173 | React 19 + Vite; endpoints served by a Vite plugin                               |
| `examples/next-account`   | `pnpm dev:next`   | 3001 | App Router route handlers, `proxy.ts` session, router-wired provider             |
| `examples/svelte-account` | `pnpm dev:svelte` | 5176 | SvelteKit `handle`, `setRouteSdk` with `goto`                                    |
| `examples/solid-account`  | `pnpm dev:solid`  | 5174 | Solid 2 + Vite                                                                   |
| `examples/web-account`    | `pnpm dev:web`    | 5175 | `<route-surface>` pages, and an embedded notifications panel that opens in place |

Each has a profile (shared action, live update), notifications (`confirm` handoff, pre-filled from the agent's draft) and a password form (user-owned: agent input is refused).

## Development

Requires Node 22+ and pnpm.

```sh
pnpm install
pnpm build        # build all packages
pnpm typecheck
pnpm test
pnpm dev:example  # build packages, then run the Nuxt example
```

## Documentation site and live demo

`apps/docs` is the documentation site, built with [Docus](https://docus.dev). It extends `examples/nuxt-account` as a Nuxt layer, so the example's capabilities and pages run inside it as a live demo at `/demo`, with a panel that plays the agent.

```sh
pnpm --filter route-sdk-docs dev        # http://localhost:3000, the demo served by Nitro
pnpm build && pnpm --filter route-sdk-docs generate   # the static site, in apps/docs/.output/public
```

The generated site is static files. Its demo server is the same `createRouteHandler`, with the example's capabilities, running in a service worker (`apps/docs/worker/`): each browser gets its own account, kept in IndexedDB. `.github/workflows/docs.yml` generates the site on every push and pull request. It publishes to GitHub Pages from `main` once the repository variable `DOCS_PAGES` is `true`, with Pages set to deploy from GitHub Actions. Pages must serve it from the root, through a custom domain: Docus's agent discovery (`llms.txt`, raw Markdown) doesn't support a base path yet. The domain is `route-sdk.js.org`, a free subdomain from [js.org](https://js.org), named in `apps/docs/public/CNAME`.

## Design

See [docs/design/001-architecture-decisions.md](docs/design/001-architecture-decisions.md).

## Try it as an agent

`pnpm dev:example` starts `examples/nuxt-account` in agent dev mode: a banner tells agents how to reach the app, and an **Agent activity** card logs every call they make through Route SDK and UI SDK.

The home page has no links to settings. An agent with the [`route-sdk` skill](skills/route-sdk/SKILL.md) (already linked in `.claude/skills/`) finds everything through `window.routeSdk`:

| Ask the agent                            | What happens                                                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "What's my email?"                       | `query("account.profile")`: answered without loading a page.                                                                                                                                                  |
| "Rename me to Ada"                       | `act("account.update-profile")`: done in one call; the home greeting, a live query, updates.                                                                                                                  |
| "Turn off security alerts, daily digest" | `act("account.update-notifications", { securityAlerts: false, digest: "daily" })` hands off (`confirm`): the form opens pre-filled with the agent's values, and the user checks them and presses Save.        |
| "Change my password"                     | `act("account.change-password")` hands off (`user-owned`): the form opens and is highlighted for the user; the agent can't fill or submit it.                                                                 |
| "I think my password leaked"             | `act("account.recover")` runs a workflow: it reads the profile, then hands the password change to the user in a modal. When they submit, the workflow finishes and records how many sessions were signed out. |

## Security model

Route SDK limits what an agent can do on the person's behalf, and hands the steps that are theirs back to them. It is not your authentication or authorization: the app still signs people in, and its `permission` rules still decide what each person may do.

What it enforces, with delegation grants on ([docs/design/008](docs/design/008-delegation-grants.md)):

- An agent call needs a grant the person approved, limited to some capabilities and an expiry (8 hours by default, at most 30 days). The person can revoke it at any time.
- An agent gets the grant's scopes intersected with the person's own permissions. A grant never adds a permission.
- A person's call to a user-owned or `confirm` action needs a one-time ticket, so an agent that sends `route-actor: user` itself is refused.
- Secret fields never reach the event store, handoff drafts, or UI snapshots. Tokens and tickets are stored only as SHA-256 hashes.

Grants are off until you pass `grants`. Without them, the server takes the `Route-Actor` header at its word, so an in-page agent can claim to be the person and skip every handoff. With `NODE_ENV=production`, the handler refuses to start that way while an action needs the person, unless you pass `grants: false`. Every example turns grants on.

What it does not guarantee:

- **Agent names are labels, not identities.** Nothing in a request proves which agent sent it. In the page, the name is what the agent says, unless your app sets `agentName`. For an agent outside the page, it is what the person typed.
- **Code in the page can act as the person.** An extension or injected script can imitate the client: ask for a ticket, approve a grant, drive a handoff. Guard the actions that matter most with a step outside the page, such as a passkey or a re-entered password.
- **Raw page access bypasses redaction.** UI SDK redacts secret fields in what the bridge returns, but a script or extension with DOM access can read the inputs directly.
- **Grant tokens are bearer tokens.** An in-page grant's token is kept in `localStorage`, but it only works with the session that approved it: a script that can read it can already act as the person. A user-bound grant, for an agent outside the page such as over MCP ([docs/design/011](docs/design/011-mcp-adapter.md)), has no session: whoever holds its token acts as the agent, within its scopes, until it expires or is revoked, even after the person signs out. Keep such grants short.

Route SDK is not a boundary against hostile code running in your origin. It makes the structured, supervised path the easiest one for the agents that people already bring to websites. See [Security and limitations](https://route-sdk.js.org/docs/project/security) on the documentation site.

## POC limitations

This is a proof of concept. Besides the security limits above, known gaps:

- **Embedded surfaces are untested.** Page and modal surfaces work end to end. Embedded ones use the same opener path but have no example.
- **WebMCP is opt-in and untested in a real WebMCP browser.** With `webmcp` on, and where the browser has `document.modelContext`, each available capability registers as a WebMCP tool, beside `route_open` and UI SDK's tools. WebMCP gives no agent identity, so it relies on grants as above.
- **Adapters other than Nuxt are less tested.** `@route-sdk/nuxt` is the one exercised properly so far. The other framework adapters have an example app each, and far less use.
- **The example's account is fake.** Each visitor gets their own in-memory user from a cookie, grants live in memory, and the password change checks nothing.

## License

Apache-2.0
