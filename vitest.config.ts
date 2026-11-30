import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // Only examples with their own test setup: the others are apps whose Vite config is not a test project.
    projects: ["packages/*", "examples/*/vitest.config.ts", "apps/docs/vitest.config.ts"],
    passWithNoTests: true,
  },
})
