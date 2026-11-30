import { createRouteSdk } from "@route-sdk/vue"
import { MANIFEST_PATH, type RouteAgent } from "@route-sdk/client"
import { defineNuxtPlugin, navigateTo, useHead, useRuntimeConfig, type Plugin } from "nuxt/app"
import { withBase } from "./paths.ts"

const plugin: Plugin<{ routeAgent: RouteAgent }> = defineNuxtPlugin((nuxtApp) => {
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
  return { provide: { routeAgent: sdk.agent } }
})

export default plugin
