---
seo:
  title: Route SDK
  description: Make websites natively operable by humans and AI agents. Capabilities, handoffs and UI bindings on top of UI SDK.
---

::u-page-hero
#title
One website. Two native interfaces.

#description
Route SDK lets a website tell agents what it can do. An agent discovers a capability, calls it in one request, and when a human has to take over, the site opens the right screen and hands it to them. No clicking through menus, no screen scraping, no MCP setup.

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
::

::u-page-section
#title
Built for agents that work beside people

#features
  :::u-page-feature
  ---
  icon: i-lucide-compass
  ---
  #title
  Capabilities, not clicks

  #description
  Every page links to a manifest of what the site can do. An agent calls `account.update-profile` directly instead of finding the settings page.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-hand
  ---
  #title
  Handoffs built in

  #description
  Some steps belong to the user. The server says so, the site opens the form, and the agent waits. Its values are pre-filled where it is allowed to help.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-eye-off
  ---
  #title
  Private by default

  #description
  Secret fields never reach the agent: not in snapshots, not in events, not in drafts. A new capability is closed to agents until you open it.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-layout-panel-left
  ---
  #title
  Bound to your UI

  #description
  Capabilities point at the screens that present them. Agents keep operating them through UI SDK components, with the same names a person sees.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-server
  ---
  #title
  Your backend, exposed

  #description
  Wrap the server functions you already have with `defineAction` and `defineQuery`. Validation, permissions and errors come with them.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-plug
  ---
  #title
  No MCP required

  #description
  Agents in the user's browser use the site as the user already signed in. Same origin, same session, no tokens to set up.
  :::
::

::u-page-section
#title
Three requests, three outcomes

#description
From the live demo. The agent never navigates on its own: the capability says where to go.

#default
  :::u-page-grid
    ::::u-page-card
    ---
    icon: i-lucide-zap
    ---
    #title
    "Rename me to Ada"

    #description
    `act("account.update-profile")` runs at once. The capability is shared, so the agent may do it alone.
    ::::

    ::::u-page-card
    ---
    icon: i-lucide-clipboard-check
    ---
    #title
    "Daily digest, please"

    #description
    `act("account.update-notifications")` needs confirmation. The form opens pre-filled; the user presses Save.
    ::::

    ::::u-page-card
    ---
    icon: i-lucide-lock
    ---
    #title
    "Change my password"

    #description
    `act("account.change-password")` is user-owned. The form opens for the user; the agent can't read or fill it.
    ::::
  :::
::
