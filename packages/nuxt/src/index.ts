import { DEFAULT_BASE_PATH, MANIFEST_PATH } from "@route-sdk/server"
import {
  addImports,
  addPlugin,
  addServerHandler,
  addServerTemplate,
  createResolver,
  defineNuxtModule,
  installModule,
  resolveFiles,
  resolvePath,
} from "@nuxt/kit"
import type { NuxtModule } from "@nuxt/schema"
import { existsSync } from "node:fs"
import { isAbsolute, join, sep } from "node:path"

export interface ModuleOptions {
  /** Directory scanned for capability definitions, relative to the server dir. Each file default-exports one capability. */
  capabilitiesDir: string
  /** File (relative to the server dir, without extension) whose default export resolves the principal from a Request. */
  contextFile: string
  /** Path prefix for Route SDK endpoints. */
  basePath: string
  /** Extra origins accepted on mutating requests, e.g. behind a proxy. */
  allowedOrigins: string[]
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
    contextFile: "route-context",
    basePath: DEFAULT_BASE_PATH,
    allowedOrigins: [],
    exposeOnWindow: false,
  },
  async setup(options, nuxt) {
    const resolver = createResolver(import.meta.url)
    const serverDir = nuxt.options.serverDir
    const capabilitiesDir = join(serverDir, options.capabilitiesDir)

    // UI SDK ships its own Nuxt module; Route SDK builds on it.
    await installModule("@ui-sdk/vue/nuxt")

    addServerTemplate({
      filename: "#route-sdk/capabilities",
      async getContents() {
        const files = existsSync(capabilitiesDir) ? await resolveFiles(capabilitiesDir, "**/*.{ts,js,mjs}") : []
        const imports = files.map((file, i) => `import c${i} from ${JSON.stringify(file)}`)
        return `${imports.join("\n")}\nexport const capabilities = [${files.map((_, i) => `c${i}`).join(", ")}]\n`
      },
    })

    addServerTemplate({
      filename: "#route-sdk/context",
      async getContents() {
        const file = await resolvePath(join(serverDir, options.contextFile))
        return existsSync(file)
          ? `export { default } from ${JSON.stringify(file)}\n`
          : "export default undefined\n"
      },
    })

    addServerTemplate({
      filename: "#route-sdk/options",
      getContents: () =>
        `export default ${JSON.stringify({ basePath: options.basePath, allowedOrigins: options.allowedOrigins })}\n`,
    })

    addServerHandler({ middleware: true, handler: resolver.resolve("./runtime/server/handler") })

    // Every page advertises the manifest, so an agent can discover capabilities from wherever it lands.
    nuxt.options.app.head.link ??= []
    // Custom rel value: unhead only types registered ones.
    nuxt.options.app.head.link.push({ rel: "agent-capabilities" as "alternate", href: MANIFEST_PATH, type: "application/json" })

    // Server templates are generated once; restart when capability files are added or removed.
    nuxt.hook("builder:watch", async (event, path) => {
      if (event !== "add" && event !== "unlink") return
      const file = isAbsolute(path) ? path : join(nuxt.options.rootDir, path)
      if (file.startsWith(capabilitiesDir + sep)) await nuxt.callHook("restart")
    })

    nuxt.options.runtimeConfig.public.routeSdk = { exposeOnWindow: options.exposeOnWindow }
    addPlugin(resolver.resolve("./runtime/plugin"))
    addImports([
      { name: "useSurface", from: "@route-sdk/vue" },
      { name: "useCapability", from: "@route-sdk/vue" },
      { name: "useHandoffDraft", from: "@route-sdk/vue" },
      { name: "useRouteAgent", from: "@route-sdk/vue" },
    ])
  },
})

export default module
