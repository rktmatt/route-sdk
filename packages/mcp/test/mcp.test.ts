import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { defineAction, defineQuery } from "@route-sdk/core"
import { createRouteHandler } from "@route-sdk/server"
import { createMemoryGrantStore, createMemoryStore } from "@route-sdk/store-memory"
import { afterEach, describe, expect, it } from "vitest"
import { z } from "zod"
import { createRouteMcp } from "../src/index.ts"

const ORIGIN = "https://shop.test"

const profile = defineQuery({
  id: "account.profile",
  description: "Read the profile.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: (_input, { principal }) => ({ userId: principal.userId, grant: principal.grant?.id }),
})

const rename = defineAction({
  id: "account.rename",
  title: "Rename",
  description: "Rename the account.",
  input: z.object({ name: z.string() }),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: ({ name }) => ({ name }),
})

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ next: z.string() }),
  fields: { next: { secret: true } },
  owner: "user",
  surfaces: [{ id: "password", kind: "page", href: "/settings/password" }],
  permission: ({ principal }) => principal.authenticated,
  handler: () => ({ done: true }),
})

const exportData = defineAction({
  id: "billing.export",
  description: "Export invoices.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: () => ({ rows: 2 }),
})

function setup() {
  const store = createMemoryStore()
  const handler = createRouteHandler({
    capabilities: [profile, rename, changePassword, exportData],
    // Signed in only with the session cookie, which an MCP client never has.
    context: (request) => ({
      principal:
        request.headers.get("cookie") === "sid=s1"
          ? { authenticated: true, userId: "u1", sessionId: "s1" }
          : { authenticated: false },
      ctx: {},
    }),
    store,
    grants: {
      store: createMemoryGrantStore(),
      principal: (grant) => ({ authenticated: true, userId: grant.userId }),
    },
  })
  const mcp = createRouteMcp({ handler, name: "shop" })

  /** What the person does on the app's settings page: approve a user-bound grant, and copy its token. */
  const connect = async (scopes: string[]) => {
    const asPerson = (path: string, body: object, headers: Record<string, string> = {}) =>
      handler(
        new Request(`${ORIGIN}/_route${path}`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            cookie: "sid=s1",
            "route-actor": "user",
            "content-type": "application/json",
            ...headers,
          },
          body: JSON.stringify(body),
        }),
      ) as Promise<Response>
    const { ticket } = (await (await asPerson("/tickets", { capability: "route.grant" })).json()) as { ticket: string }
    const minted = await asPerson(
      "/grants",
      { agent: { name: "Claude" }, scopes, binding: "user" },
      { "route-ticket": ticket },
    )
    return ((await minted.json()) as { token: string }).token
  }

  return { mcp, connect, store }
}

const clients: Client[] = []
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close()
})

async function connectAgent(mcp: (request: Request) => Promise<Response>, token: string) {
  const made = new Client({ name: "test-agent", version: "1.0.0" })
  clients.push(made)
  await made.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      fetch: (url, init) => mcp(new Request(url, init)),
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  )
  return made
}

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
    expect(content).toMatchObject({ status: "handoff", reason: "user-owned", url: `${ORIGIN}/settings/password` })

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
