import { routeRuntimeKey } from "@route-sdk/vue"
import { defineNuxtPlugin, type Plugin } from "nuxt/app"
// From the app's Vue, through Nuxt's imports: bundling Vue here would give the plugin a second copy.
import { inject, useAgentActivity, watch } from "#imports"

/**
 * With Nuxt's experimental WebMCP on, an agent tool runs app code for the agent: a capability it calls without
 * a source runs as the agent, with the agent's grant and handoffs, not as the person.
 */
const plugin: Plugin = defineNuxtPlugin({
  name: "route-sdk:agent-tools",
  dependsOn: ["route-sdk", "nuxt:agent-tools"],
  setup(nuxtApp) {
    const runtime = nuxtApp.vueApp.runWithContext(() => inject(routeRuntimeKey))
    if (!runtime) return
    const { activities } = nuxtApp.vueApp.runWithContext(() => useAgentActivity())
    let release: (() => void) | undefined
    // Nuxt adds a call's activity before its tool runs and removes it once the tool settles.
    watch(
      () => activities.value.length > 0,
      (running) => {
        if (running) release ??= runtime.agentScope()
        else {
          release?.()
          release = undefined
        }
      },
      { flush: "sync" },
    )
  },
})

export default plugin
