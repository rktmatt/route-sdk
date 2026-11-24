import vue from "@vitejs/plugin-vue"
import { defineProject } from "vitest/config"

export default defineProject({
  plugins: [vue()],
  test: { name: "nuxt-account", environment: "happy-dom", include: ["test/**/*.test.ts"] },
})
