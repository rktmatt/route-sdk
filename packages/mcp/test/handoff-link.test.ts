import { createRouteRuntime } from "@route-sdk/client"
import { WORKFLOW_PARAM } from "@route-sdk/core"
import { Window } from "happy-dom"
import { afterEach, expect, it, vi } from "vitest"
import { connectAgent, ORIGIN, setup } from "./fixtures.ts"

afterEach(() => {
  vi.unstubAllGlobals()
})

// The whole loop of review 9.1: an MCP agent hands off, the person opens the link in the app and finishes, and the
// agent's workflow completes.
it("continues the agent's workflow when the person finishes from the handoff link", async () => {
  const { mcp, connect, handler } = setup()
  const agent = await connectAgent(mcp, await connect(["account.*"]))
  const handoff = await agent.callTool({ name: "account_change-password", arguments: {} })
  const { url, workflowId } = handoff.structuredContent as { url: string; workflowId: string }
  const link = new URL(url)
  expect(link.searchParams.get(WORKFLOW_PARAM)).toBe(workflowId)

  // The person, signed in, opens the link. Only the page is a DOM: the server's requests stay Node's, with Origin.
  const page = new Window({ url: link.href })
  vi.stubGlobal("window", page)
  vi.stubGlobal("document", page.document)
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => page.requestAnimationFrame(run))
  const events: string[] = []
  const runtime = createRouteRuntime({
    fetch: async (input, init) => {
      const headers = new Headers(init?.headers)
      headers.set("cookie", "sid=s1")
      headers.set("origin", ORIGIN)
      const request = new Request(new URL(String(input), ORIGIN), { ...init, headers })
      Object.defineProperty(request, "headers", { value: headers })
      return (await handler(request)) ?? new Response("not found", { status: 404 })
    },
    ui: { snapshot: () => [], act: vi.fn(), query: vi.fn(async () => []), subscribe: () => () => {}, tools: [] },
    navigate: () => {},
  })
  runtime.agent.onEvent((event) => events.push(event.type))
  await vi.waitFor(() => expect(events).toContain("handoff.requested"))
  // The link's parameter is spent: a reload doesn't pick the handoff up again.
  expect(new URL(page.location.href).searchParams.has(WORKFLOW_PARAM)).toBe(false)

  const done = await runtime.call("action", "account.change-password", { next: "n3w-Secret!" }, { actor: "user" })
  expect(done).toMatchObject({ status: "ok" })

  const resumed = await agent.callTool({ name: "route_resume", arguments: { workflowId } })
  expect(resumed.structuredContent).toMatchObject({ workflowId, status: "completed" })
  await page.happyDOM.close()
})
