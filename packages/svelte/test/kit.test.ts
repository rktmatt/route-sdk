// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { createRouteHandle } from "../src/kit.ts"

const handle = createRouteHandle({ capabilities: [] })
const page = "<html><head><title>x</title></head><body></body></html>"

function call(path: string) {
  const url = new URL(path, "https://app.test")
  const resolve = vi.fn(
    async (_event: unknown, options?: { transformPageChunk?: (i: { html: string; done: boolean }) => unknown }) =>
      new Response(
        String(options?.transformPageChunk ? await options.transformPageChunk({ html: page, done: true }) : page),
      ),
  )
  return { response: handle({ event: { request: new Request(url), url }, resolve }), resolve }
}

describe("createRouteHandle", () => {
  it("answers Route SDK paths without resolving the page", async () => {
    const { response, resolve } = call("/.well-known/agent-capabilities.json")
    expect((await (await response).json()).capabilities).toEqual([])
    expect(resolve).not.toHaveBeenCalled()
  })

  it("adds the manifest link to pages", async () => {
    const { response } = call("/settings")
    expect(await (await response).text()).toContain(
      '<link rel="agent-capabilities" href="/.well-known/agent-capabilities.json"',
    )
  })
})
