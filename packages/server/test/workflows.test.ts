import {
  defineAction,
  defineQuery,
  defineWorkflow,
  RouteError,
  type ExecutionStore,
  type ProjectedEvent,
  readProjected,
} from "@route-sdk/core"
import { createMemoryStore } from "@route-sdk/store-memory"
import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createRouteHandler, foldWorkflow, WORKFLOW_HEADER, type EngineState } from "../src/index.ts"

const ORIGIN = "https://shop.test"

const passwordHandler = vi.fn((_input: { current: string; next: string }) => ({ sessionsRevoked: 3 }))
const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password and revoke other sessions.",
  input: z.object({ current: z.string(), next: z.string().min(12) }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "password-form", kind: "modal" }],
  handler: (input) => passwordHandler(input),
})

const alertsHandler = vi.fn((input: { enabled: boolean }) => ({ securityAlerts: input.enabled }))
const securityAlerts = defineAction({
  id: "account.security-alerts",
  description: "Turn security alerts on or off.",
  input: z.object({ enabled: z.boolean() }),
  fields: { enabled: { visibility: { agent: "full" } } },
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: (input) => {
    if (!input.enabled) throw new RouteError("refused", "Alerts can't be turned off here.", 409)
    return alertsHandler(input)
  },
})

const sessions = defineQuery({
  id: "account.sessions",
  description: "Count the signed-in sessions.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: () => ({ count: 4 }),
})

const secure = defineWorkflow({
  id: "account.secure",
  description: "Secure the account after a leak.",
  input: z.object({ alerts: z.boolean() }),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  async run({ alerts }, wf) {
    const before = await wf.query(sessions, {})
    const { sessionsRevoked } = await wf.handoff(changePassword)
    await wf.act(securityAlerts, { enabled: alerts })
    return { sessionsBefore: before.count, sessionsRevoked }
  },
})

const reachesUserOwned = defineWorkflow({
  id: "account.reach",
  description: "An agent's workflow that reaches a user-owned action.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  async run(_input, wf) {
    return wf.act(changePassword, { current: "x", next: "y" })
  },
})

const createToken = defineAction({
  id: "account.create-token",
  description: "Create an API token.",
  input: z.object({}),
  outputPolicy: { secret: ["token"] },
  owner: "shared",
  permission: () => true,
  handler: () => ({ id: "tok_1", token: "tk-9f2c" }),
})

const usesToken = defineWorkflow({
  id: "account.uses-token",
  description: "A workflow that takes a secret output as a step.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  async run(_input, wf) {
    return wf.act(createToken, {})
  },
})

function setup(store: ExecutionStore = createMemoryStore()) {
  const onError = vi.fn()
  const handler = createRouteHandler({
    capabilities: [changePassword, securityAlerts, sessions, secure, reachesUserOwned, createToken, usesToken],
    context: (request) => {
      const user = /user=(\w+)/.exec(request.headers.get("cookie") ?? "")?.[1]
      return { principal: user ? { authenticated: true, userId: user } : { authenticated: false }, ctx: {} }
    },
    store,
    onError,
  })
  const act = async (body: object, actor: "user" | "agent", user = "u1") => {
    const response = (await handler(
      new Request(`${ORIGIN}/_route/act`, {
        method: "POST",
        headers: { "content-type": "application/json", "route-actor": actor, origin: ORIGIN, cookie: `user=${user}` },
        body: JSON.stringify(body),
      }),
    ))!
    return { status: response.status, workflowId: response.headers.get(WORKFLOW_HEADER), body: await response.json() }
  }
  const stream = (workflowId: string, audience: "user" | "agent", { user = "u1", after = "" } = {}) => {
    const controller = new AbortController()
    streams.push(controller)
    return handler(
      new Request(`${ORIGIN}/_route/workflows/${workflowId}/events${after ? `?after=${after}` : ""}`, {
        headers: { "route-actor": audience, origin: ORIGIN, ...(user ? { cookie: `user=${user}` } : {}) },
        signal: controller.signal,
      }),
    ) as Promise<Response>
  }
  return { handler, act, stream, store, onError }
}

const streams: AbortController[] = []
afterEach(() => {
  for (const controller of streams.splice(0)) controller.abort()
  passwordHandler.mockClear()
  alertsHandler.mockClear()
})

async function history(store: ExecutionStore, workflowId: string, audience: "user" | "agent" | "system" = "user") {
  const log: ProjectedEvent[] = []
  for await (const event of readProjected(store, workflowId, { audience })) log.push(event)
  return log
}

/** Reads `event: event` messages off a workflow stream. */
function events(response: Response) {
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  return async (): Promise<ProjectedEvent> => {
    for (;;) {
      const boundary = buffer.indexOf("\n\n")
      if (boundary >= 0) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const lines = block.split("\n")
        const data = lines.find((line) => line.startsWith("data: "))
        if (data && lines.includes("event: event")) return JSON.parse(data.slice(6)) as ProjectedEvent
        continue
      }
      const { value, done } = await reader.read()
      if (done) throw new Error("stream closed")
      buffer += value
    }
  }
}

describe("the compromised-password scenario (001 §12)", () => {
  it("hands the password change to the person and tells the agent how it went, never what was typed", async () => {
    const { act, stream, store } = setup()

    // The agent asks; the person must do it.
    const asked = await act({ capability: "account.change-password" }, "agent")
    expect(asked.status).toBe(202)
    expect(asked.body).toMatchObject({
      status: "handoff",
      reason: "user-owned",
      capability: "account.change-password",
      surfaces: [{ id: "password-form", kind: "modal" }],
      workflowId: asked.workflowId,
    })
    const workflowId = asked.workflowId!

    // The agent follows the workflow, with its own projection.
    const next = events(await stream(workflowId, "agent"))
    expect(await next()).toMatchObject({ seq: 1, type: "action.requested", actor: { kind: "agent", onBehalfOf: "u1" } })
    expect(await next()).toMatchObject({ seq: 2, type: "handoff.opened", actor: { kind: "user", id: "u1" } })

    // The person submits the form; the client sends the workflow id back.
    const done = await act(
      {
        capability: "account.change-password",
        input: { current: "hunter2", next: "a-much-longer-secret" },
        workflowId,
      },
      "user",
    )
    expect(done).toMatchObject({ status: 200, body: { status: "ok", output: { sessionsRevoked: 3 } } })

    const requested = await next()
    expect(requested).toMatchObject({ type: "action.requested", actor: { kind: "user", id: "u1" } })
    expect(requested.data).toBeUndefined() // input is "status" for the agent by default
    // A user-owned action's output is "status" for the agent by default: it's a step the agent couldn't take.
    const completed = await next()
    expect(completed).toMatchObject({ type: "action.completed" })
    expect(completed.data).toBeUndefined()
    expect(await next()).toMatchObject({ type: "handoff.completed" })

    const everything = JSON.stringify(await history(store, workflowId, "system"))
    expect(everything).not.toContain("hunter2")
    expect(everything).not.toContain("a-much-longer-secret")
  })

  it("keeps the handoff open when the person's call fails", async () => {
    const { act, store } = setup()
    const { workflowId } = await act({ capability: "account.change-password" }, "agent")

    const failed = await act(
      { capability: "account.change-password", input: { current: "x", next: "short" }, workflowId },
      "user",
    )
    expect(failed.status).toBe(422)
    expect((await history(store, workflowId!)).map((e) => e.type)).not.toContain("handoff.completed")

    await act(
      { capability: "account.change-password", input: { current: "x", next: "long-enough-now" }, workflowId },
      "user",
    )
    expect((await history(store, workflowId!)).map((e) => e.type).at(-1)).toBe("handoff.completed")
  })

  it("doesn't open a second handoff when the agent asks again", async () => {
    const { act, store } = setup()
    const { workflowId } = await act({ capability: "account.change-password" }, "agent")
    const again = await act({ capability: "account.change-password", workflowId }, "agent")

    expect(again.body).toMatchObject({ status: "handoff", workflowId })
    expect((await history(store, workflowId!)).filter((e) => e.type === "handoff.opened")).toHaveLength(1)
  })
})

describe("defined workflows", () => {
  it("runs steps, waits for the person, then resumes where it stopped", async () => {
    const { act, store } = setup()

    const started = await act({ capability: "account.secure", input: { alerts: true } }, "agent")
    expect(started.status).toBe(202)
    expect(started.body).toMatchObject({ status: "handoff", capability: "account.change-password" })
    const workflowId = started.workflowId!
    expect(started.body.workflowId).toBe(workflowId)

    await act(
      { capability: "account.change-password", input: { current: "x", next: "a-much-longer-secret" }, workflowId },
      "user",
    )

    const log = await history(store, workflowId)
    expect(log.map((e) => [e.type, e.capability, e.actor.kind])).toEqual([
      ["workflow.started", "account.secure", "agent"],
      ["action.requested", "account.sessions", "agent"],
      ["action.completed", "account.sessions", "agent"],
      ["handoff.opened", "account.change-password", "user"],
      ["action.requested", "account.change-password", "user"],
      ["action.completed", "account.change-password", "user"],
      ["handoff.completed", "account.change-password", "user"],
      ["action.requested", "account.security-alerts", "agent"],
      ["action.completed", "account.security-alerts", "agent"],
      ["workflow.completed", "account.secure", "agent"],
    ])
    expect(log.at(-1)?.data).toEqual({ output: { sessionsBefore: 4, sessionsRevoked: 3 } })
    // Replay: each step ran exactly once.
    expect(passwordHandler).toHaveBeenCalledOnce()
    expect(alertsHandler).toHaveBeenCalledOnce()
    expect(await store.latest(workflowId)).toMatchObject({ seq: 10, state: { done: true } })
  })

  it("resumes from its checkpoint", async () => {
    const store = createMemoryStore()
    const { act } = setup(store)
    const { workflowId } = await act({ capability: "account.secure", input: { alerts: true } }, "agent")
    const read = vi.spyOn(store, "read")

    await act(
      { capability: "account.change-password", input: { current: "x", next: "a-much-longer-secret" }, workflowId },
      "user",
    )

    // Every load started after a checkpoint, never from the first event.
    expect(read.mock.calls.every(([, options]) => (options?.after ?? 0) > 0)).toBe(true)
  })

  it("resumes under the store's lock when the store has one, so instances take turns", async () => {
    const memory = createMemoryStore()
    const held: string[] = []
    const store: ExecutionStore = {
      ...memory,
      read: memory.read.bind(memory),
      exclusive: async (workflowId, run) => {
        held.push(workflowId)
        return run()
      },
    }
    const { act } = setup(store)
    const { workflowId } = await act({ capability: "account.secure", input: { alerts: true } }, "agent")
    await act(
      { capability: "account.change-password", input: { current: "x", next: "a-much-longer-secret" }, workflowId },
      "user",
    )
    expect(held).toContain(workflowId)
    expect(passwordHandler).toHaveBeenCalledOnce()
  })

  it("exports the fold its checkpoints are made with", async () => {
    const { act, store } = setup()
    const { workflowId } = await act({ capability: "account.secure", input: { alerts: true } }, "agent")
    const log = await history(store, workflowId!, "system")
    const checkpoint = await store.latest(workflowId!)

    const rebuilt = foldWorkflow(log.filter((e) => e.seq <= (checkpoint?.seq ?? 0)))
    expect(rebuilt).toEqual({ seq: checkpoint?.seq, state: checkpoint?.state })
    // From the checkpoint or from nothing, the result is the same.
    expect(
      foldWorkflow(log, checkpoint ? { seq: checkpoint.seq, state: checkpoint.state as EngineState } : undefined),
    ).toEqual(foldWorkflow(log))
    expect(foldWorkflow(log).state).toMatchObject({ owner: "u1", open: [{ capability: "account.change-password" }] })
  })

  it("fails the workflow when a step fails", async () => {
    const { act, store } = setup()
    const { workflowId } = await act({ capability: "account.secure", input: { alerts: false } }, "agent")
    const resumed = await act(
      { capability: "account.change-password", input: { current: "x", next: "a-much-longer-secret" }, workflowId },
      "user",
    )

    // The person's own call succeeded; the workflow failed after it.
    expect(resumed.status).toBe(200)
    expect((await history(store, workflowId!)).at(-1)).toMatchObject({
      type: "workflow.failed",
      data: { error: { code: "refused", message: "Alerts can't be turned off here." } },
    })
  })

  it("suspends when ownership hands a step to the person", async () => {
    const { act } = setup()
    const started = await act({ capability: "account.reach" }, "agent")
    expect(started).toMatchObject({ status: 202, body: { status: "handoff", capability: "account.change-password" } })
  })

  it("refuses to start a workflow id twice", async () => {
    const { act } = setup()
    const { workflowId } = await act({ capability: "account.secure", input: { alerts: true } }, "agent")
    const again = await act({ capability: "account.secure", input: { alerts: true }, workflowId }, "agent")
    expect(again).toMatchObject({ status: 409, body: { error: { code: "workflow_exists" } } })
  })

  it("refuses a step whose output is secret, since steps are replayed from history", async () => {
    const { act, onError } = setup()
    const started = await act({ capability: "account.uses-token" }, "agent")
    expect(started).toMatchObject({ status: 500, body: { error: { code: "internal_error" } } })
    expect(String(onError.mock.calls[0]?.[0])).toMatch(
      /can't use "account.create-token" as a step: its output is secret/,
    )
  })

  it("needs a store", () => {
    expect(() => createRouteHandler({ capabilities: [secure] })).toThrow(/needs a store/)
  })

  it("can't take a secret input, since it's stored to resume", () => {
    expect(() =>
      defineWorkflow({
        id: "account.leaky",
        description: "x",
        input: z.object({ pin: z.string() }),
        fields: { pin: { secret: true } },
        permission: () => true,
        run: async () => null,
      }),
    ).toThrow(/secret/)
  })
})

describe("a workflowId sent by the caller", () => {
  it("can't reach another user's workflow", async () => {
    const { act, store } = setup()
    const { workflowId } = await act({ capability: "account.secure", input: { alerts: true } }, "agent", "u1")
    const before = await history(store, workflowId!, "system")

    // u2 answers u1's handoff with their own password change.
    const hijack = await act(
      { capability: "account.change-password", input: { current: "x", next: "a-much-longer-secret" }, workflowId },
      "user",
      "u2",
    )

    expect(hijack.status).toBe(404)
    expect(hijack.body.error.code).toBe("unknown_workflow")
    expect(passwordHandler).not.toHaveBeenCalled()
    expect(await history(store, workflowId!, "system")).toEqual(before)
  })

  it("can't name a new workflow: ids are the server's", async () => {
    const { act, store } = setup()
    const named = await act(
      { capability: "account.security-alerts", input: { enabled: true }, workflowId: "wf_mine" },
      "user",
    )
    expect(named.status).toBe(404)
    expect(named.body.error.code).toBe("unknown_workflow")
    expect(alertsHandler).not.toHaveBeenCalled()
    expect(await history(store, "wf_mine", "system")).toEqual([])

    const fresh = await act({ capability: "account.security-alerts", input: { enabled: true } }, "user")
    expect(fresh.workflowId).toMatch(/^wf_[0-9a-f-]{36}$/)
  })
})

describe("workflow event streams", () => {
  it("is readable by its owner only", async () => {
    const { act, stream } = setup()
    const { workflowId } = await act({ capability: "account.change-password" }, "agent")

    expect((await stream(workflowId!, "user", { user: "u2" })).status).toBe(404)
    expect((await stream(workflowId!, "user", { user: "" })).status).toBe(404)
    expect((await stream("wf_nope", "user")).status).toBe(404)
    expect((await stream(workflowId!, "user")).status).toBe(200)
  })

  it("starts after a given seq", async () => {
    const { act, stream } = setup()
    const { workflowId } = await act({ capability: "account.change-password" }, "agent")
    const next = events(await stream(workflowId!, "user", { after: "1" }))
    expect(await next()).toMatchObject({ seq: 2, type: "handoff.opened" })
  })

  it("says when the past events have all been sent", async () => {
    const { act, stream } = setup()
    const { workflowId } = await act({ capability: "account.change-password" }, "agent")
    const response = await stream(workflowId!, "user")
    const text = await (async () => {
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
      let all = ""
      while (!all.includes("event: ready")) all += (await reader.read()).value ?? ""
      await reader.cancel()
      return all
    })()
    const order = [...text.matchAll(/event: (\w+)\ndata: (.*)/g)].map(([, name, data]) => [name, JSON.parse(data!).seq])
    expect(order).toEqual([
      ["event", 1],
      ["event", 2],
      ["ready", 2],
    ])
  })

  it("ends with an error when the store stops delivering, so the client reconnects", async () => {
    const memory = createMemoryStore()
    const store: ExecutionStore = {
      ...memory,
      read: memory.read.bind(memory),
      subscribe: (_id, _options, _listener, onError) => {
        setTimeout(() => onError?.(new Error("connection lost")), 0)
        return () => {}
      },
    }
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const { act, stream } = setup(store)
    const { workflowId } = await act({ capability: "account.change-password" }, "agent")
    const text = await (await stream(workflowId!, "user")).text()
    expect(text).toContain("event: ready")
    expect(text).toContain("store_unavailable")
    expect(errors).toHaveBeenCalled()
  })

  it("rejects a malformed after", async () => {
    const { act, stream } = setup()
    const { workflowId } = await act({ capability: "account.change-password" }, "agent")
    expect((await stream(workflowId!, "user", { after: "-1" })).status).toBe(400)
  })
})
