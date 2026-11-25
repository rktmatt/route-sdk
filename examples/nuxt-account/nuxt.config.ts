import { fileURLToPath } from "node:url"

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineNuxtConfig({
  compatibilityDate: "2026-11-24",
  modules: [
    "@nuxt/ui",
    "@route-sdk/nuxt",
    // When another app extends this one as a layer, it brings its own Tailwind setup.
    (_options, nuxt) => {
      if (nuxt.options.rootDir === here(".").replace(/\/$/, "")) nuxt.options.css.unshift(here("./app/assets/main.css"))
    },
  ],
  css: [here("./app/assets/handoff.css")],
  routeSdk: {
    exposeOnWindow: true,
    webmcp: true,
  },
})
