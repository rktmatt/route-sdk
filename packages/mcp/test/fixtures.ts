import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { defineAction, defineQuery, type ExecutionStore } from "@route-sdk/core"
import { createRouteHandler, type RouteHandler } from "@route-sdk/server"
import { createMemoryGrantStore, createMemoryStore } from "@route-sdk/store-memory"
import { afterEach } from "vitest"
import { z } from "zod"
import { createRouteMcp } from "../src/index.ts"

export const ORIGIN = "https://shop.test"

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

export interface Setup {
  mcp: (request: Request) => Promise<Response>
  connect: (scopes: string[]) => Promise<string>
  store: ExecutionStore
  handler: RouteHandler
}

export function setup(): Setup {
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
  const connect = async (scopes: string[]): Promise<string> => {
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

  return { mcp, connect, store, handler }
}

const clients: Client[] = []
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close()
})

export async function connectAgent(mcp: (request: Request) => Promise<Response>, token: string): Promise<Client> {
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
