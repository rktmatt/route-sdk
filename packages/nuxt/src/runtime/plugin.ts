import { createRouteSdk } from "@route-sdk/vue"
import { MANIFEST_PATH, type RouteAgent, type RouteEvent } from "@route-sdk/client"
import { defineNuxtPlugin, navigateTo, useHead, useRuntimeConfig, type Plugin } from "nuxt/app"
import { withBase } from "./paths.ts"

const plugin: Plugin<{ routeAgent: RouteAgent }> = defineNuxtPlugin({
  name: "route-sdk",
  setup(nuxtApp) {
    const runtimeConfig = useRuntimeConfig()
    const config = runtimeConfig.public.routeSdk as { basePath: string; exposeOnWindow: boolean; webmcp: boolean }
    const baseURL = runtimeConfig.app.baseURL
    const manifestPath = withBase(baseURL, MANIFEST_PATH)

    // Every page advertises the manifest, so an agent can discover capabilities from wherever it lands.
    // Custom rel value: unhead only types registered ones.
    useHead({ link: [{ rel: "agent-capabilities" as "alternate", href: manifestPath, type: "application/json" }] })

    const sdk = createRouteSdk({
      basePath: withBase(baseURL, config.basePath),
      manifestPath,
      exposeOnWindow: config.exposeOnWindow,
      webmcp: config.webmcp,
      // Router paths: navigateTo adds the base itself.
      navigate: (href) => navigateTo(href),
    })
    nuxtApp.vueApp.use(sdk)
    // Every route event as a Nuxt runtime hook, for plugins: `nuxtApp.hook("route-sdk:event", (event) => …)`.
    if (import.meta.client) {
      const callHook = nuxtApp.callHook as unknown as (name: string, event: RouteEvent) => Promise<unknown>
      sdk.agent.onEvent((event) => void callHook("route-sdk:event", event))
    }
    return { provide: { routeAgent: sdk.agent } }
  },
})

export default plugin
