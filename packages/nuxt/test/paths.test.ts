import { describe, expect, it } from "vitest"
import { withBase } from "../src/runtime/paths.ts"

describe("withBase", () => {
  it("leaves paths alone at the root", () => {
    expect(withBase("/", "/_route")).toBe("/_route")
    expect(withBase(undefined, "/.well-known/agent-capabilities.json")).toBe("/.well-known/agent-capabilities.json")
  })

  it("puts paths under app.baseURL, with or without its trailing slash", () => {
    expect(withBase("/app/", "/_route")).toBe("/app/_route")
    expect(withBase("/app", "/_route/inspector")).toBe("/app/_route/inspector")
    expect(withBase("/a/b/", "/.well-known/agent-capabilities.json")).toBe("/a/b/.well-known/agent-capabilities.json")
  })
})
