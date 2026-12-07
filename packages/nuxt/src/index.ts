import { DEFAULT_BASE_PATH, MANIFEST_PATH } from "@route-sdk/server"
import {
  addImports,
  addPlugin,
  addServerHandler,
  addServerImports,
  addServerTemplate,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  installModule,
  resolveFiles,
  resolvePath,
  useLogger,
} from "@nuxt/kit"
import type { NuxtModule } from "@nuxt/schema"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { withBase } from "./runtime/paths.ts"
import { CAPABILITY_GLOB, capabilitiesTemplate, conventionFiles, isCapabilityFile } from "./templates.ts"

export interface ModuleOptions {
  /** Directory scanned for capability definitions, relative to the server dir. Each file default-exports one capability. */
  capabilitiesDir: string
  /**
   * File (relative to the server dir, without extension) whose default export resolves the principal from the h3
   * event. Type it with `defineRouteContext`, auto-imported in the server.
   */
  contextFile: string
  /**
   * File (relative to the server dir, without extension) whose default export is an `ExecutionStore`. When present,
   * actions are recorded, handoffs open workflows, and `defineWorkflow` capabilities can run.
   */
  storeFile: string
  /**
   * File (relative to the server dir, without extension) whose default export is a `GrantStore`, or
   * `{ store, defaultTtlMs?, maxTtlMs? }`. When present, delegation grants are on: agent calls need one the person
   * approved, and the context must return `principal.sessionId`. Default-export `false` to run without grants in
   * production, where the handler otherwise refuses to start while an action needs the person.
   */
  grantsFile: string
  /**
   * File (relative to the server dir, without extension) whose default export is an `EventBus`, such as
   * `createPostgresEventBus(sql)`, so live queries and grant revokes reach every server instance. Defaults to one
   * in this process.
   */
  eventsFile: string
  /**
   * File (relative to the server dir, without extension) whose default export is an `IdempotencyStore`, such as
   * `createPostgresIdempotencyStore(sql)`, so a retry that reaches another server instance replays the first
   * response. Defaults to keys in each instance's memory.
   */
  idempotencyFile: string
  /** Path prefix for Route SDK endpoints, under `app.baseURL`. */
  basePath: string
  /** Extra origins accepted on mutating requests, e.g. behind a proxy. */
  allowedOrigins: string[]
  /** Expose the bridge on `window.routeSdk`. */
  exposeOnWindow: boolean
  /**
   * Register capabilities and UI SDK's tools with the browser's agent through WebMCP.
   * Only a boolean: functions can't go through runtime config. For a custom `allow`, use `@route-sdk/vue` directly.
   */
  webmcp: boolean
  /**
   * Serve the execution inspector at `<basePath>/inspector` and add a Nuxt DevTools tab for it. Under `nuxt dev`
   * only, and only with the token in the link printed at startup: a production build never contains it.
   */
  inspector: boolean
  /**
   * Say in the manifest that the app is a simulation, so an agent testing it may play the person (docs/design/013).
   * Takes effect outside production only, over stores marked `simulation` (store-memory's).
   */
  simulation: boolean
}

const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: "@route-sdk/nuxt",
    configKey: "routeSdk",
  },
  defaults: {
    capabilitiesDir: "capabilities",
    contextFile: "route-context",
    storeFile: "route-store",
    grantsFile: "route-grants",
    eventsFile: "route-events",
    idempotencyFile: "route-idempotency",
    basePath: DEFAULT_BASE_PATH,
    allowedOrigins: [],
    exposeOnWindow: false,
    webmcp: false,
    inspector: true,
    simulation: false,
  },
  async setup(options, nuxt) {
    const resolver = createResolver(import.meta.url)
    const logger = useLogger("route-sdk")
    // Highest priority first: the app, then each layer it extends. A layer can ship capabilities too.
    const serverDirs = [
      ...new Set(
        nuxt.options._layers.map((layer) => resolve(layer.config.rootDir, layer.config.serverDir ?? "server")),
      ),
    ]
    const capabilitiesDirs = serverDirs.map((dir) => join(dir, options.capabilitiesDir))

    // UI SDK ships its own Nuxt module; Route SDK builds on it.
    await installModule("@ui-sdk/vue/nuxt")

    addServerTemplate({
      filename: "#route-sdk/capabilities",
      async getContents() {
        // The same file path in a higher-priority layer replaces the lower one.
        const byName = new Map<string, { file: string; label: string }>()
        for (const dir of capabilitiesDirs) {
          if (!existsSync(dir)) continue
          for (const file of await resolveFiles(dir, CAPABILITY_GLOB)) {
            const path = relative(dir, file)
            if (!isCapabilityFile(path)) continue
            const name = path.replace(/\.(ts|js|mjs)$/, "")
            if (!byName.has(name)) byName.set(name, { file, label: relative(nuxt.options.rootDir, file) })
          }
        }
        return capabilitiesTemplate([...byName.values()])
      },
    })

    addServerTemplate({
      filename: "#route-sdk/context",
      async getContents() {
        for (const dir of serverDirs) {
          const file = await resolvePath(join(dir, options.contextFile))
          if (existsSync(file)) return `export { default } from ${JSON.stringify(file)}\n`
        }
        if (nuxt.options.dev) {
          logger.warn(
            `No server/${options.contextFile}.ts: every caller is anonymous, so capabilities that need a signed-in principal show as unavailable.`,
          )
        }
        return "export default undefined\n"
      },
    })

    addServerTemplate({
      filename: "#route-sdk/store",
      async getContents() {
        for (const dir of serverDirs) {
          const file = await resolvePath(join(dir, options.storeFile))
          if (existsSync(file)) return `export { default } from ${JSON.stringify(file)}\n`
        }
        return "export default undefined\n"
      },
    })

    addServerTemplate({
      filename: "#route-sdk/events",
      async getContents() {
        for (const dir of serverDirs) {
          const file = await resolvePath(join(dir, options.eventsFile))
          if (existsSync(file)) return `export { default } from ${JSON.stringify(file)}\n`
        }
        return "export default undefined\n"
      },
    })

    addServerTemplate({
      filename: "#route-sdk/idempotency",
      async getContents() {
        for (const dir of serverDirs) {
          const file = await resolvePath(join(dir, options.idempotencyFile))
          if (existsSync(file)) return `export { default } from ${JSON.stringify(file)}\n`
        }
        return "export default undefined\n"
      },
    })

    addServerTemplate({
      filename: "#route-sdk/grants",
      async getContents() {
        for (const dir of serverDirs) {
          const file = await resolvePath(join(dir, options.grantsFile))
          if (existsSync(file)) return `export { default } from ${JSON.stringify(file)}\n`
        }
        return "export default undefined\n"
      },
    })

    // Without `app.baseURL`: the handlers add it at runtime, since NUXT_APP_BASE_URL can change it after the build.
    const basePath = options.basePath.replace(/\/+$/, "")
    addServerTemplate({
      filename: "#route-sdk/options",
      getContents: () =>
        `export default ${JSON.stringify({ basePath, allowedOrigins: options.allowedOrigins, simulation: options.simulation })}\n`,
    })

    const inspectorPath = `${basePath}/inspector`
    if (nuxt.options.dev && options.inspector) {
      // Nitro routes are matched under `app.baseURL`, most specific first, so these win over `<basePath>/**`.
      const inspector = resolver.resolve("./runtime/server/inspector")
      addServerHandler({ route: inspectorPath, handler: inspector })
      addServerHandler({ route: `${inspectorPath}/**`, handler: inspector })
      // Kept in the build dir, so a restart (a new capability file) doesn't sign the open page out (review 8.7).
      const tokenFile = join(nuxt.options.buildDir, "route-sdk", "inspector-token")
      let token = existsSync(tokenFile) ? readFileSync(tokenFile, "utf8").trim() : ""
      if (!/^\w{32,}$/.test(token)) {
        token = randomBytes(16).toString("hex")
        mkdirSync(join(nuxt.options.buildDir, "route-sdk"), { recursive: true })
        writeFileSync(tokenFile, token, { mode: 0o600 })
      }
      nuxt.options.runtimeConfig.routeSdkInspector = { token }
      const entry = `${withBase(nuxt.options.app.baseURL, inspectorPath)}?token=${token}`
      nuxt.hook("listen", (_server, listener: { url?: string }) => {
        logger.info(`Inspector: ${listener.url ? new URL(entry, listener.url).href : entry}`)
      })
      // A hook of @nuxt/devtools, typed only when its kit is installed.
      const hook = nuxt.hook as unknown as (name: string, run: (tabs: unknown[]) => void) => void
      hook("devtools:customTabs", (tabs) => {
        tabs.push({
          name: "route-sdk",
          title: "Route SDK",
          icon: "carbon:flow-data",
          view: { type: "iframe", src: entry },
        })
      })
    }

    // Nitro routes, not a middleware: page views never reach the handler, and Nitro mounts them under `app.baseURL`.
    // A path outside these is the app's own, so a page or server route can't be shadowed.
    const handler = resolver.resolve("./runtime/server/handler")
    addServerHandler({ route: MANIFEST_PATH, handler })
    addServerHandler({ route: `${basePath}/**`, handler })

    // Server templates are generated once; restart when a capability or a convention file is added or removed.
    const conventions = conventionFiles(options)
    nuxt.hook("builder:watch", async (event, path) => {
      if (event !== "add" && event !== "unlink") return
      const file = isAbsolute(path) ? path : join(nuxt.options.rootDir, path)
      const capability = capabilitiesDirs.some((dir) => file.startsWith(dir + sep))
      const convention = serverDirs.some((dir) =>
        conventions.includes(relative(dir, file).replace(/\.(ts|js|mjs)$/, "")),
      )
      if (capability || convention) await nuxt.callHook("restart")
    })

    nuxt.options.runtimeConfig.public.routeSdk = {
      basePath,
      exposeOnWindow: options.exposeOnWindow,
      webmcp: options.webmcp,
    }
    addPlugin(resolver.resolve("./runtime/plugin"))
    // Nuxt's agent tools run app code for an agent: count their capability calls as the agent's.
    if (nuxt.options.experimental.webmcp) {
      addPlugin({ src: resolver.resolve("./runtime/agent-tools"), mode: "client" })
    }
    addServerImports([
      { name: "defineRouteContext", from: resolver.resolve("./runtime/server/context") },
      { name: "revokeRouteGrants", from: resolver.resolve("./runtime/server/handler") },
    ])
    addImports([
      { name: "useSurface", from: "@route-sdk/vue" },
      { name: "useCapability", from: "@route-sdk/vue" },
      { name: "useHandoffDraft", from: "@route-sdk/vue" },
      { name: "useRouteAgent", from: "@route-sdk/vue" },
      { name: "useRouteRuntime", from: "@route-sdk/vue" },
      { name: "useRouteEvent", from: "@route-sdk/vue" },
    ])
    // `nuxtApp.hook("route-sdk:event", …)`, for listeners that live as long as the app (review 9.4).
    addTypeTemplate({
      filename: "types/route-sdk-hooks.d.ts",
      getContents: () =>
        [
          'import type { RouteEvent } from "@route-sdk/client"',
          'declare module "#app" {',
          "  interface RuntimeNuxtHooks {",
          '    "route-sdk:event": (event: RouteEvent) => void | Promise<void>',
          "  }",
          "}",
          "export {}",
          "",
        ].join("\n"),
    })
  },
})

export default module
