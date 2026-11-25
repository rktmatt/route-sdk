import { routeSdkDevServer } from "@route-sdk-examples/account/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react(), routeSdkDevServer()],
  server: { port: 5173 },
})
