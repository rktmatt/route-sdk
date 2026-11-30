export default defineNuxtConfig({
  compatibilityDate: "2026-11-24",
  modules: ["@nuxt/ui", "@route-sdk/nuxt"],
  css: ["~/assets/main.css", "~/assets/handoff.css"],
  routeSdk: {
    exposeOnWindow: true,
    webmcp: true,
  },
})
