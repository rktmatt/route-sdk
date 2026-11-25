// @vitest-environment node
import { defineQuery } from "@route-sdk/core"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { createRouteHandlers } from "../src/server.ts"

const ping = defineQuery({
  id: "app.ping",
  description: "Answer pong.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: () => "pong",
})

const { GET, POST, proxy } = createRouteHandlers({ capabilities: [ping] })
const url = (path: string) => `https://app.test${path}`

describe("createRouteHandlers", () => {
  it("serves the manifest and runs capabilities from route files", async () => {
    const manifest = await GET(new Request(url("/.well-known/agent-capabilities.json")))
    expect((await manifest.json()).capabilities.map((c: { id: string }) => c.id)).toEqual(["app.ping"])

    const response = await POST(
      new Request(url("/_route/query"), {
        method: "POST",
        headers: { origin: "https://app.test", "content-type": "application/json", "route-actor": "user" },
        body: JSON.stringify({ capability: "app.ping", input: {} }),
      }),
    )
    expect(await response.json()).toMatchObject({ status: "ok", output: "pong" })
  })

  it("answers 404 from a route file for paths it does not own", async () => {
    expect((await GET(new Request(url("/_route/nope")))).status).toBe(404)
  })

  it("lets other requests through the proxy", async () => {
    expect(await proxy(new Request(url("/settings")))).toBeUndefined()
    expect((await proxy(new Request(url("/.well-known/agent-capabilities.json"))))?.status).toBe(200)
  })
})
