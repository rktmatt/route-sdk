import { createRouteSdk } from "@route-sdk/vue"
import type { RouteAgent } from "@route-sdk/client"
import { defineNuxtPlugin, navigateTo, useRuntimeConfig, type Plugin } from "nuxt/app"

const plugin: Plugin<{ routeAgent: RouteAgent }> = defineNuxtPlugin((nuxtApp) => {
  const config = useRuntimeConfig().public.routeSdk as { exposeOnWindow: boolean; webmcp: boolean }
  const sdk = createRouteSdk({
    exposeOnWindow: config.exposeOnWindow,
    webmcp: config.webmcp,
    navigate: (href) => navigateTo(href),
  })
  nuxtApp.vueApp.use(sdk)
  return { provide: { routeAgent: sdk.agent } }
})

export default plugin
