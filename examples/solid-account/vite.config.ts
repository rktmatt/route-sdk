import { routeSdkDevServer } from "@route-sdk-examples/account/vite"
import solid from "@solidjs/vite-plugin"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [solid(), routeSdkDevServer()],
  // The Solid plugin serves @ui-sdk/solid unbundled. Keep @ui-sdk/core unbundled too, or the agent bridge
  // (@route-sdk/client) gets a pre-bundled copy of it and sees none of the components.
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  server: { port: 5174 },
  preview: { port: 5174 },
})
