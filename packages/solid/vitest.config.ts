import solid from "@solidjs/vite-plugin"
import { defineProject } from "vitest/config"

export default defineProject({
  plugins: [solid()],
  test: { name: "solid", environment: "happy-dom" },
})
