import { fileURLToPath } from "node:url"
import { buildDemoWorker } from "./worker/build-worker"

const demo = (path: string) => fileURLToPath(new URL(`../../examples/nuxt-account/${path}`, import.meta.url))
const demoPages = demo("app/pages")

export default defineNuxtConfig({
  // The docs theme, then the example app as a layer: its capabilities, surfaces and pages become the live demo.
  extends: ["docus", "../../examples/nuxt-account"],
  modules: [
    // The example's `css` uses `~`, which a layer resolves against this app. Docus brings Tailwind, through Nuxt UI,
    // and defines the design tokens the example's components use: keep only the example's own styles, from its
    // directory, and drop its Tailwind plugin.
    (_options, nuxt) => {
      nuxt.options.css = nuxt.options.css.filter((entry) => !String(entry).startsWith("~/assets/"))
      nuxt.options.css.push(demo("app/assets/handoff.css"))
      const isTailwind = (plugin: unknown) =>
        String((plugin as { name?: unknown } | null)?.name).startsWith("@tailwindcss/")
      nuxt.options.vite.plugins = (nuxt.options.vite.plugins ?? []).filter(
        (plugin) => !(Array.isArray(plugin) ? plugin.some(isTailwind) : isTailwind(plugin)),
      )
    },
    // A generated site has no server: the demo's Route SDK handler runs in a service worker instead.
    (_options, nuxt) => {
      if (!nuxt.options._generate) return
      nuxt.options.runtimeConfig.public.demoWorker = true
      nuxt.hook("nitro:build:public-assets", (nitro) => buildDemoWorker(nitro.options.output.publicDir))
    },
  ],
  runtimeConfig: {
    public: { demoWorker: false },
  },
  nitro: {
    // Agents that fetch the manifest directly, without the page, get the file.
    prerender: { routes: ["/.well-known/agent-capabilities.json"] },
  },
  compatibilityDate: "2026-11-24",
  site: {
    name: "Route SDK",
    url: process.env.NUXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  },
  llms: {
    domain: process.env.NUXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  },
  sitemap: {
    // Docus lists content pages only; the demo home is a regular page.
    urls: ["/demo"],
  },
  routeRules: {
    // The demo's settings pages are a fake account: keep them out of search results and the sitemap.
    "/settings/**": { robots: false },
  },
  routeSdk: {
    exposeOnWindow: true,
  },
  hooks: {
    "pages:extend"(pages) {
      for (const page of pages) {
        if (!page.file?.startsWith(demoPages)) continue
        // The example's home becomes /demo; its settings pages keep the paths its capabilities point to.
        if (page.path === "/") {
          page.path = "/demo"
          page.name = "demo"
        }
        page.meta = { ...page.meta, layout: "demo" }
      }
    },
  },
})
