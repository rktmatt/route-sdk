<script lang="ts">
  import "@ui-sdk/core/web.css"
  import "@route-sdk-examples/account/style.css"
  import { goto } from "$app/navigation"
  import { setRouteSdk } from "@route-sdk/svelte"
  import { setHandoffs } from "#lib/handoffs.svelte.ts"

  let { children } = $props()
  // exposeOnWindow: agents reach the bridge as window.routeSdk. Page surfaces open with SvelteKit's router.
  setRouteSdk({ exposeOnWindow: true, navigate: (href) => goto(href) })
  setHandoffs()
</script>

<div class="app">
  <header>
    <div><strong>Account</strong> <span class="muted">· SvelteKit + Route SDK</span></div>
    <nav>
      <a href="/">Home</a>
      <a href="/settings/profile">Profile</a>
      <a href="/settings/notifications">Notifications</a>
      <a href="/settings/security">Security</a>
    </nav>
  </header>
  {@render children()}
</div>
