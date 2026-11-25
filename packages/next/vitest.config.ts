import { defineProject } from "vitest/config"

export default defineProject({
  test: { name: "next", environment: "happy-dom" },
})
