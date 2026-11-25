import { routeSdkDevServer } from "@route-sdk-examples/account/vite"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [routeSdkDevServer()],
  server: { port: 5175 },
  preview: { port: 5175 },
})
