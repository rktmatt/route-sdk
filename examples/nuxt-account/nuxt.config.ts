import tailwindcss from "@tailwindcss/vite"

export default defineNuxtConfig({
  compatibilityDate: "2026-11-24",
  // UI SDK for behaviour, Tailwind for looks, and the components in app/components/ui/ as the design system.
  modules: ["@route-sdk/nuxt"],
  vite: { plugins: [tailwindcss()] },
  css: ["~/assets/main.css", "~/assets/handoff.css"],
  routeSdk: {
    exposeOnWindow: true,
    webmcp: true,
    // Fake data only (store-memory): agents testing the app may play the person. Never in production.
    simulation: true,
  },
})
