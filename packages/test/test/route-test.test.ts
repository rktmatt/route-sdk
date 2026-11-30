import { defineAction, defineQuery, defineWorkflow, type Capability } from "@route-sdk/core"
import { createMemoryStore } from "@route-sdk/store-memory"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createRouteHarness, createRouteTest, replay, simulateUser } from "../src/index.ts"

interface Ctx {
  account: { name: string; sessions: number }
}

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ current: z.string(), next: z.string().min(8) }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  outputPolicy: { visibility: { agent: "full" } },
  permission: ({ principal }) => principal.authenticated,
  handler: (_input, { ctx }: { ctx: Ctx }) => ({ sessionsRevoked: ctx.account.sessions }),
})

const rename = defineAction({
  id: "account.rename",
  description: "Rename the account.",
  input: z.object({ name: z.string() }),
  owner: "shared",
  permission: () => true,
  handler: ({ name }, { ctx }: { ctx: Ctx }) => {
    ctx.account.name = name
    return { name }
  },
})

const profile = defineQuery({
  id: "account.profile",
  description: "Read the profile.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: (_input, { ctx }: { ctx: Ctx }) => ({ name: ctx.account.name }),
})

const recover = defineWorkflow({
  id: "account.recover",
  description: "Recover the account.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  async run(_input, wf) {
    const { name } = await wf.query(profile, {})
    const { sessionsRevoked } = await wf.handoff(changePassword)
    return { name, sessionsRevoked }
  },
})

const capabilities: Capability[] = [changePassword, rename, profile, recover]
const ctx = (): Ctx => ({ account: { name: "Ada", sessions: 3 } })

const defineTest = createRouteTest({ capabilities, ctx })

describe("createRouteTest", () => {
  // 001 §10, as written there.
  defineTest("compromised password", async ({ agent, user, store }) => {
    const r = await agent.act({ capability: "account.change-password", input: {} })
    expect(r.status).toBe("handoff")
    const workflowId = r.workflowId ?? ""
    await user.complete(workflowId, { current: "old", next: "n3w-Secret!" })
    const resumed = await agent.resume({ workflowId })
    expect(resumed).toMatchObject({ status: "completed", output: { sessionsRevoked: 3 } })
    await expect(store.read(workflowId, "agent")).not.toContainValue("n3w-Secret!")
    await expect(store.read(workflowId, "agent")).toContainEvent("handoff.completed")
  })

  defineTest("each test gets fresh data", async ({ agent }) => {
    await agent.act({ capability: "account.rename", input: { name: "Grace" } })
    expect(await agent.query({ capability: "account.profile" })).toEqual({ status: "ok", output: { name: "Grace" } })
  })

  defineTest("…as this one shows", async ({ agent }) => {
    expect(await agent.query({ capability: "account.profile" })).toEqual({ status: "ok", output: { name: "Ada" } })
  })

  defineTest("a defined workflow waits on the person, then finishes", async ({ agent, user }) => {
    const started = await agent.act({ capability: "account.recover" })
    const workflowId = started.workflowId ?? ""
    expect(await agent.resume({ workflowId })).toMatchObject({
      status: "waiting",
      waitingOn: [{ capability: "account.change-password", reason: "user-owned" }],
    })
    await user.complete(workflowId, { current: "old", next: "n3w-Secret!" })
    expect(await agent.resume({ workflowId })).toMatchObject({
      status: "completed",
      output: { name: "Ada", sessionsRevoked: 3 },
    })
  })

  defineTest("discovery runs as the agent", async ({ agent }) => {
    const found = await agent.discover("password")
    expect(found.map((entry) => [entry.id, entry.mode])).toEqual([["account.change-password", "handoff"]])
  })
})

describe("simulateUser", () => {
  const realStore = () => ({ ...createMemoryStore(), simulation: false })

  it("refuses a store that isn't marked simulation: true", () => {
    const harness = createRouteHarness({ capabilities, ctx, store: realStore() })
    expect(() => simulateUser(harness)).toThrow(/simulation: true/)
  })

  it("refuses NODE_ENV production, even over store-memory", () => {
    vi.stubEnv("NODE_ENV", "production")
    try {
      expect(() => simulateUser(createRouteHarness({ capabilities, ctx, grants: true }))).toThrow(/simulateUser/)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("isn't run for an agent alone", async () => {
    const { agent } = createRouteHarness({ capabilities, ctx, store: realStore() })
    expect((await agent.act({ capability: "account.rename", input: { name: "Lin" } })).status).toBe("ok")
  })
})

describe("matchers", () => {
  const event = {
    id: "e1",
    workflowId: "wf",
    seq: 1,
    at: "",
    actor: { kind: "agent" as const },
    type: "action.failed" as const,
  }

  it("find a string inside any string or key", async () => {
    const leaked = [{ ...event, data: { error: { code: "x", message: "rejected hunter22!" } } }]
    await expect(leaked).toContainValue("hunter22")
    await expect([{ ...event, data: { output: { hunter22: 1 } } }]).toContainValue("hunter22")
    await expect([event]).not.toContainValue("hunter22")
  })

  it("compare other values deeply", async () => {
    await expect([{ ...event, data: { output: { n: [1, 2] } } }]).toContainValue([1, 2])
    await expect([{ ...event, data: { output: { n: 12 } } }]).not.toContainValue(1)
  })

  it("match an event by type or by fields", async () => {
    await expect([event]).toContainEvent("action.failed")
    await expect([event]).toContainEvent({ type: "action.failed", actor: { kind: "agent" } })
    await expect([event]).not.toContainEvent({ type: "action.failed", actor: { kind: "user" } })
  })

  it("explain a failure with the events they saw", async () => {
    await expect(expect([event]).toContainEvent("handoff.completed")).rejects.toThrow(/#1 action\.failed by agent/)
    await expect(expect([{ ...event, data: { output: "a secret" } }]).not.toContainValue("secret")).rejects.toThrow(
      /events\[0\]\.data\.output/,
    )
  })
})

describe("grants", () => {
  it("lets the agent ask the simulated person once, then hold the grant", async () => {
    const harness = createRouteHarness({ capabilities, ctx, grants: true })
    const { agent } = harness
    const user = simulateUser(harness)
    expect((await agent.act({ capability: "account.rename", input: { name: "Lin" } })).status).toBe("ok")
    expect(agent.grant?.scopes).toEqual(["account.rename"])
    expect(await user.grants()).toHaveLength(1)

    await agent.query({ capability: "account.profile" })
    expect(agent.grant?.scopes).toEqual(["account.rename", "account.profile"])
  })

  it("gives the person's own user-owned call a ticket by itself", async () => {
    const user = simulateUser(createRouteHarness({ capabilities, ctx, grants: true }))
    const done = await user.act({ capability: "account.change-password", input: { current: "a", next: "12345678" } })
    expect(done).toMatchObject({ status: "ok", output: { sessionsRevoked: 3 } })
  })

  it("resumes through the workflow stream, so the grant's scope applies (review 8.6)", async () => {
    const harness = createRouteHarness({ capabilities, ctx, grants: true })
    const { agent } = harness
    const user = simulateUser(harness)
    const { workflowId: own = "" } = await agent.act({ capability: "account.recover" })
    expect(await agent.resume({ workflowId: own })).toMatchObject({ status: "waiting" })

    // The person's own workflow, which the agent's grant (account.recover) doesn't cover.
    const { workflowId: theirs = "" } = await user.act({ capability: "account.rename", input: { name: "Lin" } })
    expect(theirs).not.toBe("")
    await expect(agent.resume({ workflowId: theirs })).rejects.toMatchObject({ code: "grant_scope" })
    await expect(agent.resume({ workflowId: "nope" })).rejects.toMatchObject({ code: "unknown_workflow" })
  })

  it("returns grant_denied when the person refuses", async () => {
    const harness = createRouteHarness({ capabilities, ctx, grants: true, connect: () => null })
    expect(await harness.agent.act({ capability: "account.rename", input: { name: "Lin" } })).toMatchObject({
      status: "error",
      error: { code: "grant_denied" },
    })
  })

  it("can't approve a grant over a real store", async () => {
    const harness = createRouteHarness({
      capabilities,
      ctx,
      grants: true,
      store: { ...createMemoryStore(), simulation: false },
    })
    await expect(harness.agent.act({ capability: "account.rename", input: { name: "Lin" } })).rejects.toThrow(
      /simulation: true/,
    )
  })
})

describe("replay", () => {
  async function record() {
    const harness = createRouteHarness({ capabilities, ctx })
    const { workflowId = "" } = await harness.agent.act({ capability: "account.recover" })
    await simulateUser(harness).complete(workflowId, { current: "old", next: "n3w-Secret!" })
    return harness.store.read(workflowId, "system")
  }

  it("records the same history against the same code", async () => {
    const recorded = await record()
    const result = await replay(createRouteHarness({ capabilities, ctx }), recorded, {
      secrets: { "account.change-password": { current: "old", next: "n3w-Secret!" } },
    })
    expect(result.differences).toEqual([])
    expect(result.calls.map((call) => [call.actor, call.capability, call.response.status])).toEqual([
      ["agent", "account.recover", "handoff"],
      ["user", "account.change-password", "ok"],
    ])
  })

  it("shows where changed code makes history differ", async () => {
    const recorded = await record()
    const changed = createRouteHarness({ capabilities, ctx: () => ({ account: { name: "Ada", sessions: 0 } }) })
    const result = await replay(changed, recorded, {
      secrets: { "account.change-password": { current: "old", next: "n3w-Secret!" } },
    })
    expect(result.differences.map((d) => [d.recorded?.type, d.replayed?.data])).toEqual([
      ["action.completed", { output: { sessionsRevoked: 0 } }],
      ["workflow.completed", { output: { name: "Ada", sessionsRevoked: 0 } }],
    ])
  })

  it("asks for the secrets the recording left out", async () => {
    const recorded = await record()
    await expect(replay(createRouteHarness({ capabilities, ctx }), recorded)).rejects.toThrow(
      /secret fields that weren't recorded \(current, next\)/,
    )
  })

  defineTest("is a fixture too", async ({ replay: again }) => {
    const result = await again(await record(), {
      secrets: { "account.change-password": { current: "old", next: "n3w-Secret!" } },
    })
    expect(result.differences).toEqual([])
  })
})
