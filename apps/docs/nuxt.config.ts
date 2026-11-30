import { fileURLToPath } from "node:url"

const demo = (path: string) => fileURLToPath(new URL(`../../examples/nuxt-account/${path}`, import.meta.url))
const demoPages = demo("app/pages")

export default defineNuxtConfig({
  // The docs theme, then the example app as a layer: its capabilities, surfaces and pages become the live demo.
  extends: ["docus", "../../examples/nuxt-account"],
  modules: [
    // The example's `css` uses `~`, which a layer resolves against this app. Docus brings Tailwind and Nuxt UI, so
    // keep only the example's own styles, from its directory.
    (_options, nuxt) => {
      nuxt.options.css = nuxt.options.css.filter((entry) => !String(entry).startsWith("~/assets/"))
      nuxt.options.css.push(demo("app/assets/handoff.css"))
    },
  ],
  compatibilityDate: "2026-11-24",
  site: {
    name: "Route SDK",
    url: process.env.NUXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  },
  llms: {
    domain: process.env.NUXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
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
