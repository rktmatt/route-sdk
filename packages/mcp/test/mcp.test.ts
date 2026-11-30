import { describe, expect, it } from "vitest"
import { connectAgent, ORIGIN, setup } from "./fixtures.ts"

describe("createRouteMcp", () => {
  it("refuses a request without a bearer token", async () => {
    const { mcp } = setup()
    const response = await mcp(new Request(`${ORIGIN}/mcp`, { method: "POST", body: "{}" }))
    expect(response.status).toBe(401)
    expect(response.headers.get("www-authenticate")).toMatch(/^Bearer/)
  })

  it("lists the tools the grant covers, and runs them as its user without the session", async () => {
    const { mcp, connect } = setup()
    const agent = await connectAgent(mcp, await connect(["account.*"]))

    const { tools } = await agent.listTools()
    expect(tools.map((t) => t.name).toSorted()).toEqual([
      "account_change-password",
      "account_profile",
      "account_rename",
      "route_resume",
    ])
    expect(tools.find((t) => t.name === "account_rename")).toMatchObject({
      title: "Rename",
      inputSchema: { type: "object", properties: { name: { type: "string" } } },
      annotations: { readOnlyHint: false },
    })

    const renamed = await agent.callTool({ name: "account_rename", arguments: { name: "Ada" } })
    expect(renamed.structuredContent).toEqual({ name: "Ada" })
    const read = await agent.callTool({ name: "account_profile", arguments: {} })
    expect(read.structuredContent).toMatchObject({ userId: "u1", grant: expect.stringMatching(/^grant_/) })

    const invalid = await agent.callTool({ name: "account_rename", arguments: { name: 1 } })
    expect(invalid).toMatchObject({ isError: true, structuredContent: { error: { code: "invalid_input" } } })
    const outside = await agent.callTool({ name: "billing.export", arguments: {} })
    expect(outside).toMatchObject({ isError: true, structuredContent: { error: { code: "unknown_tool" } } })
  })

  it("hands a user-owned action back with a link, and reads its workflow", async () => {
    const { mcp, connect } = setup()
    const agent = await connectAgent(mcp, await connect(["account.*"]))
    const handoff = await agent.callTool({ name: "account_change-password", arguments: {} })
    expect(handoff.isError).toBeFalsy()
    const content = handoff.structuredContent as { url: string; workflowId: string; reason: string }
    expect(content).toMatchObject({
      status: "handoff",
      reason: "user-owned",
      url: `${ORIGIN}/settings/password?route-workflow=${content.workflowId}`,
    })

    const resumed = await agent.callTool({ name: "route_resume", arguments: { workflowId: content.workflowId } })
    expect(resumed.structuredContent).toMatchObject({
      workflowId: content.workflowId,
      status: "waiting",
      waitingOn: [{ capability: "account.change-password", reason: "user-owned" }],
    })
    const unknown = await agent.callTool({ name: "route_resume", arguments: { workflowId: "wf_nope" } })
    expect(unknown).toMatchObject({ isError: true, structuredContent: { error: { code: "unknown_workflow" } } })
  })

  it("lists only route_resume for a token the app doesn't know", async () => {
    const { mcp } = setup()
    const agent = await connectAgent(mcp, "not-a-grant")
    expect((await agent.listTools()).tools.map((t) => t.name)).toEqual(["route_resume"])
    const call = await agent.callTool({ name: "account_profile", arguments: {} })
    expect(call.isError).toBe(true)
  })
})
