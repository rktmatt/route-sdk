export default defineNuxtConfig({
  compatibilityDate: "2026-11-24",
  modules: ["@nuxt/ui", "@route-sdk/nuxt"],
  css: ["~/assets/main.css"],
  routeSdk: {
    exposeOnWindow: true,
  },
})
