import { defineAction, defineQuery, defineWorkflow, type ExecutionStore } from "@route-sdk/core"
import { createRouteHandler, WORKFLOW_HEADER } from "@route-sdk/server"
import { createMemoryStore } from "@route-sdk/store-memory"
import { z } from "zod"

const ORIGIN = "http://localhost:3000"

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ current: z.string(), next: z.string() }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  permission: ({ principal }) => principal.authenticated,
  handler: () => ({ sessionsRevoked: 2 }),
})

const rename = defineAction({
  id: "account.rename",
  description: "Rename the account.",
  input: z.object({ name: z.string() }),
  owner: "shared",
  permission: () => true,
  handler: ({ name }) => ({ name }),
})

const profile = defineQuery({
  id: "account.profile",
  description: "Read the profile.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: () => ({ name: "Ada", email: "ada@example.test" }),
})

const recover = defineWorkflow({
  id: "account.recover",
  description: "Recover the account.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  async run(_input, wf) {
    const { email } = await wf.query(profile, {})
    const { sessionsRevoked } = await wf.handoff(changePassword)
    return { email, sessionsRevoked }
  },
})

export const SECRET = "n3w-Secret-horse!"

/** A store with one defined workflow waiting on the person, and one finished rename. */
export async function recorded(store: ExecutionStore = createMemoryStore()): Promise<{
  store: ExecutionStore
  renamed: string
  recovering: string
  finish: () => Promise<string>
}> {
  const handler = createRouteHandler({
    capabilities: [changePassword, rename, profile, recover],
    context: () => ({ principal: { authenticated: true, userId: "u1" }, ctx: {} }),
    store,
  })
  const act = async (body: object, actor: "user" | "agent") => {
    const headers = new Headers({ "content-type": "application/json", "route-actor": actor, origin: ORIGIN })
    const request = new Request(`${ORIGIN}/_route/act`, { method: "POST", headers, body: JSON.stringify(body) })
    // happy-dom drops Origin, a header only browsers may set: put it back.
    if (request.headers.get("origin") !== ORIGIN) Object.defineProperty(request, "headers", { value: headers })
    const response = (await handler(request))!
    return response.headers.get(WORKFLOW_HEADER) ?? ""
  }
  const renamed = await act({ capability: "account.rename", input: { name: "Lin" } }, "agent")
  const recovering = await act({ capability: "account.recover" }, "agent")
  const finish = () =>
    act(
      { capability: "account.change-password", input: { current: "old", next: SECRET }, workflowId: recovering },
      "user",
    )
  return { store, renamed, recovering, finish }
}
