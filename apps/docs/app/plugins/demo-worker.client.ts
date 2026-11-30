// On the static site, the demo's server runs in a service worker (worker/demo-worker.ts). The Route SDK runtime
// starts after this plugin, once the worker answers this page's requests.
export default defineNuxtPlugin({
  name: "demo-worker",
  enforce: "pre",
  async setup() {
    const { app, public: config } = useRuntimeConfig()
    if (!config.demoWorker || !("serviceWorker" in navigator)) return
    const registration = await navigator.serviceWorker.register(`${app.baseURL}demo-worker.js`, {
      scope: app.baseURL,
    })
    if (navigator.serviceWorker.controller) return
    await new Promise<void>((resolve) => {
      navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true })
      // A hard reload leaves the page outside an active worker: ask it to take the page back.
      registration.active?.postMessage("claim")
      // Never hold the docs back: without the worker, the demo's calls fail and say so.
      setTimeout(resolve, 5000)
    })
  },
})
