import { defineConfig } from "vitest/config"

// Only the docs' own checks: the site itself is built by `nuxt generate` in CI.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } })
