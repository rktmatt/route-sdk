import { defineAction, RouteError, type ExecutionStore, type ProjectedEvent, readProjected } from "@route-sdk/core"
import { createMemoryIdempotencyStore, createMemoryStore } from "@route-sdk/store-memory"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createRouteHandler, WORKFLOW_HEADER } from "../src/index.ts"

const ORIGIN = "https://shop.test"

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ current: z.string(), next: z.string().min(12) }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  permission: () => true,
  handler: ({ current }) => {
    if (current === "wrong") throw new RouteError("wrong_password", "The current password is wrong.", 403)
    return { sessionsRevoked: 3 }
  },
})

const rename = defineAction({
  id: "account.rename",
  description: "Rename.",
  input: z.object({ name: z.string() }),
  fields: { name: { visibility: { agent: "full" } } },
  owner: "shared",
  permission: () => true,
  handler: ({ name }) => ({ name }),
})

function setup(store: ExecutionStore = createMemoryStore()) {
  const onError = vi.fn()
  const handler = createRouteHandler({
    capabilities: [changePassword, rename],
    context: () => ({ principal: { authenticated: true, userId: "u1" }, ctx: {} }),
    store,
    onError,
  })
  const act = (body: object, actor = "user") =>
    handler(
      new Request(`${ORIGIN}/_route/act`, {
        method: "POST",
        headers: { "content-type": "application/json", "route-actor": actor, origin: ORIGIN },
        body: JSON.stringify(body),
      }),
    ) as Promise<Response>
  return { handler, act, store, onError }
}

async function history(store: ExecutionStore, workflowId: string, audience: "user" | "agent" = "user") {
  const events: ProjectedEvent[] = []
  for await (const event of readProjected(store, workflowId, { audience })) events.push(event)
  return events
}

describe("recording actions", () => {
  it("records the request and its completion, without secrets", async () => {
    const { act, store } = setup()
    const response = await act({
      capability: "account.change-password",
      input: { current: "old-secret-value", next: "new-secret-value" },
    })
    const workflowId = response.headers.get(WORKFLOW_HEADER)!

    expect(response.status).toBe(200)
    const events = await history(store, workflowId)
    expect(events.map((e) => [e.seq, e.type, e.actor])).toEqual([
      [1, "action.requested", { kind: "user", id: "u1" }],
      [2, "action.completed", { kind: "user", id: "u1" }],
    ])
    expect(events[0]?.redacted).toEqual(["current", "next"])
    expect(events[1]?.data).toEqual({ output: { sessionsRevoked: 3 } })
    expect(JSON.stringify(events)).not.toContain("secret-value")
  })

  it("records a failure with its code and message", async () => {
    const { act, store } = setup()
    const response = await act({
      capability: "account.change-password",
      input: { current: "wrong", next: "new-secret-value" },
    })
    const events = await history(store, response.headers.get(WORKFLOW_HEADER)!)
    expect(events.at(-1)).toMatchObject({
      type: "action.failed",
      data: { error: { code: "wrong_password", message: "The current password is wrong." } },
    })
  })

  it("opens a workflow for a handoff and names it in the 202", async () => {
    const { act, store } = setup()
    const response = await act({ capability: "account.change-password", input: {} }, "agent")
    const workflowId = response.headers.get(WORKFLOW_HEADER)!

    expect(response.status).toBe(202)
    expect(await response.json()).toMatchObject({ status: "handoff", workflowId })
    const events = await history(store, workflowId)
    expect(events.map((e) => [e.type, e.actor])).toEqual([
      ["action.requested", { kind: "agent", onBehalfOf: "u1" }],
      ["handoff.opened", { kind: "user", id: "u1" }],
    ])
  })

  it("groups calls that continue a workflow the server gave", async () => {
    const { act, store } = setup()
    const first = await act({ capability: "account.rename", input: { name: "Ada" } })
    const workflowId = first.headers.get(WORKFLOW_HEADER)!
    const second = await act({ capability: "account.rename", input: { name: "Grace" }, workflowId })

    expect(second.headers.get(WORKFLOW_HEADER)).toBe(workflowId)
    const asAgent = await history(store, workflowId, "agent")
    expect(asAgent.map((e) => [e.seq, e.type, e.data?.input])).toEqual([
      [1, "action.requested", { name: "Ada" }],
      [2, "action.completed", undefined],
      [3, "action.requested", { name: "Grace" }],
      [4, "action.completed", undefined],
    ])
  })

  it("starts a new workflow per call otherwise", async () => {
    const { act } = setup()
    const a = await act({ capability: "account.rename", input: { name: "Ada" } })
    const b = await act({ capability: "account.rename", input: { name: "Ada" } })
    expect(a.headers.get(WORKFLOW_HEADER)).toMatch(/^wf_/)
    expect(a.headers.get(WORKFLOW_HEADER)).not.toBe(b.headers.get(WORKFLOW_HEADER))
  })

  it("rejects a malformed workflow id", async () => {
    const { act } = setup()
    const response = await act({ capability: "account.rename", input: { name: "Ada" }, workflowId: "../etc" })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: { code: "invalid_workflow_id" } })
  })

  it("runs nothing when the request can't be recorded", async () => {
    const store = createMemoryStore()
    vi.spyOn(store, "append").mockRejectedValue(new Error("disk full"))
    const handler = vi.spyOn(rename, "handler")
    const { act, onError } = setup(store)

    const response = await act({ capability: "account.rename", input: { name: "Ada" } })

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: { code: "store_unavailable" } })
    expect(handler).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalled()
    handler.mockRestore()
  })

  it("returns the real result when only the outcome can't be recorded", async () => {
    const store = createMemoryStore()
    const append = store.append.bind(store)
    vi.spyOn(store, "append").mockImplementationOnce(append).mockRejectedValueOnce(new Error("disk full"))
    const { act, onError } = setup(store)

    const response = await act({ capability: "account.rename", input: { name: "Ada" } })

    expect(response.status).toBe(200)
    expect(onError).toHaveBeenCalledOnce()
  })

  it("does not record twice when an idempotency key replays", async () => {
    const { act, store } = setup()
    const body = { capability: "account.rename", input: { name: "Ada" }, idempotencyKey: "k1" }
    const first = await act(body)
    await act(body)
    expect(await history(store, first.headers.get(WORKFLOW_HEADER)!)).toHaveLength(2)
  })

  it("leaves queries and the no-store setup alone", async () => {
    const handler = createRouteHandler({ capabilities: [rename] })
    const response = await handler(
      new Request(`${ORIGIN}/_route/act`, {
        method: "POST",
        headers: { "content-type": "application/json", "route-actor": "user", origin: ORIGIN },
        body: JSON.stringify({ capability: "account.rename", input: { name: "Ada" } }),
      }),
    )
    expect(response?.headers.has(WORKFLOW_HEADER)).toBe(false)
  })

  it("refuses a store built for another contract", () => {
    expect(() => createRouteHandler({ capabilities: [], store: { contract: 1 } as unknown as ExecutionStore })).toThrow(
      /contract 1/,
    )
  })
})

describe("what a call leaves in history", () => {
  it("keeps only the validated input", async () => {
    const { act, store } = setup()
    const response = await act({ capability: "account.rename", input: { name: "Ada", junk: "x".repeat(10_000) } })
    const [requested] = await history(store, response.headers.get(WORKFLOW_HEADER)!)
    expect(requested?.data?.input).toEqual({ name: "Ada" })
  })

  it("keeps a refusal, never the input that was sent", async () => {
    const { act, store } = setup()
    const response = await act({ capability: "account.rename", input: { name: 42, junk: "x".repeat(10_000) } })
    expect(response.status).toBe(422)
    const events = await history(store, response.headers.get(WORKFLOW_HEADER)!)
    expect(events.map((e) => [e.type, e.data])).toEqual([
      ["action.failed", { error: { code: "invalid_input", message: "Input failed validation." } }],
    ])
  })
})

describe("idempotency keys", () => {
  const createToken = defineAction({
    id: "account.create-token",
    description: "Create an API token.",
    input: z.object({}),
    outputPolicy: { secret: ["token"] },
    owner: "shared",
    permission: () => true,
    handler: () => ({ id: `tok_${++tokens}`, token: "tk-9f2c" }),
  })
  let tokens = 0

  const handlerFor = (principal: { authenticated: boolean; userId?: string; sessionId?: string }) => {
    const handler = createRouteHandler({ capabilities: [rename, createToken], context: () => ({ principal, ctx: {} }) })
    return async (capability: string, idempotencyKey: string) =>
      (await handler(
        new Request(`${ORIGIN}/_route/act`, {
          method: "POST",
          headers: { "content-type": "application/json", "route-actor": "user", origin: ORIGIN },
          body: JSON.stringify({ capability, input: {}, idempotencyKey }),
        }),
      ))!.json()
  }

  it("replay a call once, but never its secret output", async () => {
    const call = handlerFor({ authenticated: true, userId: "u1" })
    const first = await call("account.create-token", "k1")
    const again = await call("account.create-token", "k1")
    expect(first.output).toEqual({ id: "tok_1", token: "tk-9f2c" })
    expect(again.output).toEqual({ id: "tok_1" })
    expect(tokens).toBe(1)
  })

  describe("shared between instances", () => {
    const slow = defineAction({
      id: "account.slow",
      description: "Takes a while.",
      input: z.object({}),
      owner: "shared",
      permission: () => true,
      handler: () => new Promise((resolve) => setTimeout(() => resolve({ done: ++tokens }), 30)),
    })
    const failing = defineAction({
      id: "account.flaky",
      description: "Fails once.",
      input: z.object({}),
      owner: "shared",
      permission: () => true,
      handler: () => {
        if (++tokens === 1) throw new Error("down")
        return { ok: true }
      },
    })
    const instances = () => {
      const store = createMemoryIdempotencyStore()
      const instance = () => {
        const handler = createRouteHandler({
          capabilities: [createToken, slow, failing],
          context: () => ({ principal: { authenticated: true, userId: "u1" }, ctx: {} }),
          idempotency: { store },
          onError: () => {},
        })
        return async (capability: string, idempotencyKey: string) => {
          const response = (await handler(
            new Request(`${ORIGIN}/_route/act`, {
              method: "POST",
              headers: { "content-type": "application/json", "route-actor": "user", origin: ORIGIN },
              body: JSON.stringify({ capability, input: {}, idempotencyKey }),
            }),
          ))!
          return { status: response.status, body: await response.json() }
        }
      }
      return [instance(), instance()] as const
    }

    it("replays on another instance, without the secret output", async () => {
      tokens = 0
      const [a, b] = instances()
      expect((await a("account.create-token", "k1")).body.output).toEqual({ id: "tok_1", token: "tk-9f2c" })
      expect((await b("account.create-token", "k1")).body.output).toEqual({ id: "tok_1" })
      expect(tokens).toBe(1)
      expect((await b("account.slow", "k1")).body.error.code).toBe("idempotency_conflict")
    })

    it("tells a retry on another instance that the first call is still running", async () => {
      tokens = 0
      const [a, b] = instances()
      const first = a("account.slow", "k2")
      await new Promise((resolve) => setTimeout(resolve, 5))
      const retry = await b("account.slow", "k2")
      expect(retry.status).toBe(409)
      expect(retry.body.error.code).toBe("idempotency_in_progress")
      expect((await first).body).toEqual({ status: "ok", output: { done: 1 } })
      expect((await b("account.slow", "k2")).body).toEqual({ status: "ok", output: { done: 1 } })
      expect(tokens).toBe(1)
    })

    it("shares one run between concurrent calls on the same instance", async () => {
      tokens = 0
      const [a] = instances()
      const [one, two] = await Promise.all([a("account.slow", "k3"), a("account.slow", "k3")])
      expect([one.body, two.body]).toEqual([
        { status: "ok", output: { done: 1 } },
        { status: "ok", output: { done: 1 } },
      ])
    })

    it("frees the key after a server error, so a retry runs", async () => {
      tokens = 0
      const [a, b] = instances()
      expect((await a("account.flaky", "k4")).status).toBe(500)
      expect((await b("account.flaky", "k4")).body).toEqual({ status: "ok", output: { ok: true } })
    })
  })

  it("aren't shared between callers who aren't signed in", async () => {
    tokens = 0
    const anonymous = handlerFor({ authenticated: false })
    await anonymous("account.create-token", "k1")
    await anonymous("account.create-token", "k1")
    expect(tokens).toBe(2)
  })
})
