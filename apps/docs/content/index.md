---
seo:
  title: Websites built for people and their agents
  description: Websites built for people and their agents. Capabilities agents call instead of clicking, handoffs that keep people in charge, and secret fields kept out of everything the agent receives.
---

::u-page-hero
---
orientation: horizontal
---
#headline
  :::u-badge{label="Open source · proof of concept" color="neutral" variant="subtle"}
  :::

#title
Your website has a second kind of user.

#description
People are sending agents to use websites for them. Today those agents squint at screens, guess which menu holds the setting, and see everything along the way. Route SDK gives your site a native interface for them: what it can do, who may do it, and when a person has to take over.

#links
  :::u-button
  ---
  size: xl
  to: /demo
  icon: i-lucide-play
  ---
  Try the live demo
  :::

  :::u-button
  ---
  color: neutral
  size: xl
  to: /docs/getting-started/introduction
  trailing-icon: i-lucide-arrow-right
  variant: subtle
  ---
  Read the docs
  :::

#default
  ```ts [what an agent does on your site]
  await routeSdk.discover("password")
  // → account.change-password: yours alone, handoff

  await routeSdk.act({
    capability: "account.update-profile",
    input: { name: "Ada" },
  })
  // → ok. One call, no page, no clicking.

  await routeSdk.act({ capability: "account.change-password" })
  // → handoff. The form opens for the person.
  //   The agent can't read or fill it.
  ```
::

::u-page-section
#title
Agents use the web like a stranger would

#description
Screen readers for robots: slow, brittle, and blind to what the site actually allows.

#features
  :::u-page-feature
  ---
  icon: i-lucide-scan-eye
  ---
  #title
  They scrape

  #description
  To change one setting, an agent reads page after page, including your balance, your messages and your address. Nothing tells it what it may look at.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-mouse-pointer-click
  ---
  #title
  They guess

  #description
  Menus move, labels change, buttons hide behind hovers. Every task starts with a search, and every redesign breaks it.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-shield-question
  ---
  #title
  They can't tell what's yours

  #description
  Paying, deleting, changing a password: some steps must be the person's own. Today an agent finds out by trying, or the site blocks every agent.
  :::
::

::u-page-section
#title
Say what your site can do, once

#description
A capability is a server function with a name, a schema, a permission and an owner. From that one definition, Route SDK serves every audience.

#features
  :::u-page-feature
  ---
  icon: i-lucide-users
  ---
  #title
  People get your UI

  #description
  The same forms and pages as today. Each capability points at the screen that presents it, so a person can always take over.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-bot
  ---
  #title
  Agents in the page get a bridge

  #description
  `window.routeSdk` discovers capabilities, calls them, and operates UI SDK components by the names a person sees. Same origin, same session, nothing to install.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-plug-zap
  ---
  #title
  Agents outside get MCP

  #description
  Claude, Cursor or any MCP client connects with a grant the person created, scoped and revocable. Browser agents get the same tools through WebMCP.
  :::
::

::u-page-section
#title
People stay in charge

#description
Every call goes through three checks: may this person do it, may an agent do it for them, and what may each side see afterwards.

#default
  :::u-page-grid
    ::::u-page-card
    ---
    icon: i-lucide-zap
    ---
    #title
    Shared: the agent just does it

    #description
    "Rename me to Ada." `account.update-profile` runs in one call. No page opens.
    ::::

    ::::u-page-card
    ---
    icon: i-lucide-clipboard-check
    ---
    #title
    Confirm: the agent prepares, you press Save

    #description
    "Daily digest, please." The notifications form opens filled in with the agent's values. Nothing changes until you approve.
    ::::

    ::::u-page-card
    ---
    icon: i-lucide-lock
    ---
    #title
    User-owned: hands off

    #description
    "Change my password." The form opens for you. Its fields are secret: the agent can't fill them, and their values never appear in what it receives or in any event.
    ::::

    ::::u-page-card
    ---
    icon: i-lucide-key-round
    ---
    #title
    Grants, not keys

    #description
    An agent asks once. You choose which capabilities, for how long, and revoke them whenever you like. It never gets more than you have.
    ::::

    ::::u-page-card
    ---
    icon: i-lucide-history
    ---
    #title
    Workflows that wait for you

    #description
    "I think my password leaked." The agent starts a recovery, waits while you change your password, then picks up where you left off.
    ::::

    ::::u-page-card
    ---
    icon: i-lucide-eye-off
    ---
    #title
    Private by default

    #description
    A new capability belongs to the person until you open it. Secret fields stay out of snapshots, drafts, history and outputs.
    ::::
  :::
::

::u-page-section
#title
Your agents become your testers

#description
An app that describes itself to agents can be tested by agents. Every journey goes through the handler, the permissions, the handoffs and the redaction your users' agents will meet.

#features
  :::u-page-feature
  ---
  icon: i-lucide-flask-conical
  ---
  #title
  Journeys in code

  #description
  A simulated agent and a simulated person run each scenario through your real handler, in milliseconds. Matchers prove that what the person typed never reached the agent.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-rotate-ccw
  ---
  #title
  Replays at each release

  #description
  Every workflow records what the agent and the person did. Replay it against new code and see what changed.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-scroll-text
  ---
  #title
  Testing manuals, run by agents

  #description
  Journeys written in plain language. In a simulation, over fake data only, agents play both the person and their assistant through your real UI, at every release, and code checks that no secret crossed.
  :::

#links
  :::u-button
  ---
  color: neutral
  variant: outline
  to: /docs/concepts/testing-with-agents
  trailing-icon: i-lucide-arrow-right
  ---
  Testing with agents
  :::
::

::u-page-section
#title
Fits the stack you have

#description
Wrap the server functions you already have with `defineAction` and `defineQuery`. Mount one fetch-standard handler. Bind each capability to its screen with [UI SDK](https://ui-sdk.dev) components.

#links
  :::u-button
  ---
  color: neutral
  variant: outline
  to: /docs/getting-started/installation
  trailing-icon: i-lucide-arrow-right
  ---
  Nuxt, Vue, Next.js, React, SvelteKit, Solid, web components and Hono
  :::
::

::u-page-section
  :::u-page-c-t-a
  ---
  title: See it work, in your browser
  description: The demo is a small account app with an agent you can play. Its server is the real Route SDK handler, running in a service worker, so your account never leaves this browser. Bring your own agent too, or call window.routeSdk.discover() from the console.
  variant: subtle
  links:
    - label: Open the demo
      to: /demo
      icon: i-lucide-play
    - label: GitHub
      to: https://github.com/rktmatt/route-sdk
      icon: i-simple-icons-github
      color: neutral
      variant: outline
  ---
  :::
::
