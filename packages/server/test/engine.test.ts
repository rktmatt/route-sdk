import { defineAction, defineWorkflow, RouteError, type ExecutionStore, readProjected } from "@route-sdk/core"
import { createMemoryGrantStore, createMemoryStore } from "@route-sdk/store-memory"
import { beforeEach, describe, expect, it } from "vitest"
import { z } from "zod"
import { createRouteHandler, WORKFLOW_HEADER } from "../src/index.ts"

const ORIGIN = "https://shop.test"
let charges = 0
let flaky = 0

const confirmPay = defineAction({
  id: "pay.confirm",
  description: "The person confirms the payment.",
  input: z.object({}),
  owner: "user",
  permission: () => true,
  handler: () => ({ confirmed: true }),
})
const charge = defineAction({
  id: "pay.charge",
  description: "Charge the card.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    return { charge: ++charges }
  },
})
const coupon = defineAction({
  id: "pay.coupon",
  description: "Apply a coupon, which may be refused.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: () => {
    flaky++
    throw new RouteError("expired", "The coupon expired.", 409)
  },
})
const checkout = defineWorkflow({
  id: "pay.checkout",
  description: "Check out.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  async run(_input, wf) {
    try {
      await wf.act(coupon, {})
    } catch {
      // Without the coupon, then.
    }
    await wf.handoff(confirmPay)
    return wf.act(charge, {})
  },
})

beforeEach(() => {
  charges = 0
  flaky = 0
})

function setup(workflow = checkout, store: ExecutionStore = createMemoryStore()) {
  const handler = createRouteHandler({
    capabilities: [confirmPay, charge, coupon, workflow],
    store,
    context: () => ({ principal: { authenticated: true, userId: "u1" }, ctx: {} }),
  })
  const act = async (body: object, actor: string) => {
    const response = (await handler(
      new Request(`${ORIGIN}/_route/act`, {
        method: "POST",
        headers: { "content-type": "application/json", "route-actor": actor, origin: ORIGIN },
        body: JSON.stringify(body),
      }),
    ))!
    return { status: response.status, workflowId: response.headers.get(WORKFLOW_HEADER)!, body: await response.json() }
  }
  const events = async (workflowId: string) => {
    const log = []
    for await (const event of readProjected(store, workflowId, { audience: "system" })) log.push(event)
    return log
  }
  return { act, events, store }
}

describe("resuming a workflow", () => {
  it("runs the next step once, even when the person confirms twice at once", async () => {
    const { act } = setup()
    const { workflowId } = await act({ capability: "pay.checkout", input: {} }, "agent")
    const confirm = () => act({ capability: "pay.confirm", input: {}, workflowId }, "user")
    await Promise.all([confirm(), confirm()])
    expect(charges).toBe(1)
  })

  it("replays a failed step's error instead of running it again", async () => {
    const { act } = setup()
    const { workflowId } = await act({ capability: "pay.checkout", input: {} }, "agent")
    await act({ capability: "pay.confirm", input: {}, workflowId }, "user")
    expect(flaky).toBe(1)
    expect(charges).toBe(1)
  })

  it("fails, naming the step, when the code changed under a waiting workflow", async () => {
    const store = createMemoryStore()
    const { act } = setup(checkout, store)
    const { workflowId } = await act({ capability: "pay.checkout", input: {} }, "agent")

    // Deployed while it waited: the charge now comes first.
    const reordered = defineWorkflow({
      ...checkout,
      async run(_input, wf) {
        const charged = await wf.act(charge, {})
        await wf.handoff(confirmPay)
        return charged
      },
    })
    const after = setup(reordered, store)
    await after.act({ capability: "pay.confirm", input: {}, workflowId }, "user")

    expect(charges).toBe(0)
    expect((await after.events(workflowId)).at(-1)).toMatchObject({
      type: "workflow.failed",
      data: { error: { code: "workflow_changed" } },
    })
    expect(String((await after.events(workflowId)).at(-1)?.data?.error?.message)).toContain(
      'step 0 was "pay.coupon" and is now "pay.charge"',
    )
  })
})

describe("a workflow an agent started under a grant", () => {
  it("stops at the next resume once the person revoked the grant", async () => {
    const store = createMemoryStore()
    const handler = createRouteHandler({
      capabilities: [confirmPay, charge, coupon, checkout],
      store,
      grants: { store: createMemoryGrantStore() },
      context: () => ({ principal: { authenticated: true, userId: "u1", sessionId: "s1" }, ctx: {} }),
    })
    const request = (path: string, init: { method?: string; actor: string; headers?: object; body?: object }) =>
      handler(
        new Request(`${ORIGIN}/_route${path}`, {
          method: init.method ?? "POST",
          headers: { origin: ORIGIN, "route-actor": init.actor, "content-type": "application/json", ...init.headers },
          ...(init.body ? { body: JSON.stringify(init.body) } : {}),
        }),
      ) as Promise<Response>
    const ticket = async (capability: string) =>
      ((await (await request("/tickets", { actor: "user", body: { capability } })).json()) as { ticket: string }).ticket
    const approved = (await (
      await request("/grants", {
        actor: "user",
        headers: { "route-ticket": await ticket("route.grant") },
        body: { agent: { name: "Agent" }, scopes: ["pay.*"] },
      })
    ).json()) as { token: string; grant: { id: string } }

    const started = await request("/act", {
      actor: "agent",
      headers: { "route-grant": approved.token },
      body: { capability: "pay.checkout", input: {} },
    })
    const workflowId = started.headers.get(WORKFLOW_HEADER)!
    await request(`/grants/${approved.grant.id}`, { method: "DELETE", actor: "user" })

    const confirmed = await request("/act", {
      actor: "user",
      headers: { "route-ticket": await ticket("pay.confirm") },
      body: { capability: "pay.confirm", input: {}, workflowId },
    })

    expect(confirmed.status).toBe(200)
    expect(charges).toBe(0)
    const log = []
    for await (const event of readProjected(store, workflowId, { audience: "system" })) log.push(event)
    expect(log.at(-1)).toMatchObject({ type: "workflow.failed", data: { error: { code: "grant_revoked" } } })
  })
})
