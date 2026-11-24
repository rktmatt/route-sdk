import { addImports, addPlugin, createResolver, defineNuxtModule, installModule } from "@nuxt/kit"
import type { NuxtModule } from "@nuxt/schema"

export interface ModuleOptions {
  /** Directory scanned for capability definitions, relative to the server dir. */
  capabilitiesDir: string
  /** Expose the bridge on `window.routeSdk`. */
  exposeOnWindow: boolean
}

const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: "@route-sdk/nuxt",
    configKey: "routeSdk",
  },
  defaults: {
    capabilitiesDir: "capabilities",
    exposeOnWindow: false,
  },
  async setup(options, nuxt) {
    const resolver = createResolver(import.meta.url)

    // UI SDK ships its own Nuxt module; Route SDK builds on it.
    await installModule("@ui-sdk/vue/nuxt")

    nuxt.options.runtimeConfig.public.routeSdk = { exposeOnWindow: options.exposeOnWindow }
    addPlugin(resolver.resolve("./runtime/plugin"))
    addImports([
      { name: "useSurface", from: "@route-sdk/vue" },
      { name: "useRouteAgent", from: "@route-sdk/vue" },
    ])

    // TODO(phase-1): scan server/<capabilitiesDir>, mount createRouteHandler in Nitro,
    // inject the manifest <link> into every page head.
  },
})

export default module
