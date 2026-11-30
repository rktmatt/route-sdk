import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  assertStoreContract,
  createEvent,
  defineAction,
  project,
  summarize,
  hasSecretOutput,
  type Capability,
  type ExecutionEvent,
  type ExecutionStore,
  type PendingEvent,
} from "../src/index.ts"

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ current: z.string(), next: z.string(), reason: z.string() }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  permission: () => true,
  handler: () => ({ sessionsRevoked: 3 }),
})

const updateProfile = defineAction({
  id: "account.update-profile",
  description: "Update the profile.",
  input: z.object({ name: z.string(), bio: z.string(), tags: z.array(z.string()), nickname: z.string() }),
  fields: {
    name: { visibility: { agent: "full" } },
    bio: { visibility: { agent: "summary" } },
    tags: { visibility: { agent: "summary" } },
  },
  owner: "shared",
  outputPolicy: { visibility: { agent: "summary" } },
  permission: () => true,
  handler: () => ({ ok: true }),
})

/** What a store would do with an event: give it an id, a seq and a time. */
const stored = (event: PendingEvent, seq = 1): ExecutionEvent => ({
  ...event,
  id: `e${seq}`,
  seq,
  at: "2026-11-25T00:00:00.000Z",
})

describe("createEvent", () => {
  it("never hands a secret to the store", async () => {
    const append = vi.fn<ExecutionStore["append"]>(async () => [])
    const event = createEvent({
      workflowId: "wf_1",
      type: "action.completed",
      actor: { kind: "user", id: "u1" },
      capability: changePassword,
      data: { input: { current: "old-secret", next: "new-secret", reason: "leak" }, output: { sessionsRevoked: 3 } },
    })

    await append("wf_1", [event])

    const sent = JSON.stringify(append.mock.calls)
    expect(sent).not.toContain("old-secret")
    expect(sent).not.toContain("new-secret")
    expect(event.data?.input).toEqual({ reason: "leak" })
    expect(event.redacted).toEqual(["current", "next"])
    expect(event.capability).toBe("account.change-password")
  })

  it("lists only the secret fields that were sent", () => {
    const event = createEvent({
      workflowId: "wf_1",
      type: "action.requested",
      actor: { kind: "agent" },
      capability: changePassword,
      data: { input: { reason: "leak" } },
    })
    expect(event.redacted).toBeUndefined()
  })

  it("refuses input without its capability", () => {
    expect(() =>
      createEvent({
        workflowId: "wf_1",
        type: "action.requested",
        actor: { kind: "agent" },
        data: { input: { a: 1 } },
      }),
    ).toThrow(/capability/)
  })

  it("drops input that isn't an object", () => {
    const event = createEvent({
      workflowId: "wf_1",
      type: "action.requested",
      actor: { kind: "agent" },
      capability: changePassword,
      data: { input: "old-secret" },
    })
    expect(event.data).toBeUndefined()
  })

  it("copies the data, so later changes to the caller's objects don't leak in", () => {
    const input = { name: "Ada", bio: "x", tags: [], nickname: "a" }
    const event = createEvent({
      workflowId: "wf_1",
      type: "action.completed",
      actor: { kind: "user" },
      capability: updateProfile,
      data: { input },
    })
    input.name = "changed"
    expect(event.data?.input?.name).toBe("Ada")
  })

  it("captures the visibility policy", () => {
    const event = createEvent({
      workflowId: "wf_1",
      type: "action.completed",
      actor: { kind: "user" },
      capability: updateProfile,
    })
    expect(event.policy).toEqual({
      input: { name: "full", bio: "summary", tags: "summary" },
      inputDefault: "status",
      output: "summary",
    })
  })

  it("can only be built by createEvent", () => {
    // @ts-expect-error -- a plain object is not a PendingEvent: it may not have been redacted.
    const forged: PendingEvent = { workflowId: "wf_1", type: "action.completed", actor: { kind: "user" }, policy: {} }
    expect(forged).toBeDefined()
  })
})

describe("secret output", () => {
  const createToken = defineAction({
    id: "account.create-token",
    description: "Create an API token.",
    input: z.object({ label: z.string() }),
    outputPolicy: { secret: ["token"] },
    owner: "shared",
    permission: () => true,
    handler: () => ({ id: "tok_1", token: "tk-9f2c" }),
  })
  const draft = (capability: Capability, output: unknown) =>
    createEvent({
      workflowId: "wf_1",
      type: "action.completed",
      actor: { kind: "user" },
      capability,
      data: { input: { label: "ci" }, output },
    })

  it("removes the listed keys before the store sees them, and records which", () => {
    const event = draft(createToken, { id: "tok_1", token: "tk-9f2c" })
    expect(event.data?.output).toEqual({ id: "tok_1" })
    expect(event.redactedOutput).toEqual(["token"])
    expect(JSON.stringify(event)).not.toContain("tk-9f2c")
  })

  it("removes the whole output with secret: true", () => {
    const whole = defineAction({ ...createToken, outputPolicy: { secret: true } })
    const event = draft(whole, { token: "tk-9f2c" })
    expect(event.data).toEqual({ input: { label: "ci" } })
    expect(event.redactedOutput).toBe(true)
  })

  it("fails closed when keys are listed but the output isn't an object", () => {
    const event = draft(createToken, "tk-9f2c")
    expect(event.data).not.toHaveProperty("output")
    expect(event.redactedOutput).toBe(true)
  })

  it("records nothing when a listed key wasn't returned", () => {
    expect(draft(createToken, { id: "tok_1" }).redactedOutput).toBeUndefined()
  })

  it("refuses output without its capability", () => {
    expect(() =>
      createEvent({ workflowId: "wf_1", type: "workflow.completed", actor: { kind: "system" }, data: { output: 1 } }),
    ).toThrow(/capability/)
  })

  it("is reported by hasSecretOutput", () => {
    expect(hasSecretOutput(createToken)).toBe(true)
    expect(hasSecretOutput(defineAction({ ...createToken, outputPolicy: { secret: [] } }))).toBe(false)
    expect(hasSecretOutput(changePassword)).toBe(false)
  })
})

describe("secret-looking values", () => {
  // Assembled, so secret scanners on the repo don't flag the fixture.
  const stripeKey = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_")
  const config = defineAction({
    id: "billing.configure",
    description: "Configure billing.",
    input: z.object({ settings: z.object({ key: z.string() }), reviewed: z.string() }),
    fields: { reviewed: { secret: false } },
    owner: "shared",
    permission: () => true,
    handler: () => null,
  })
  const record = (input: unknown, output?: unknown) =>
    createEvent({
      workflowId: "wf_1",
      type: "action.completed",
      actor: { kind: "user" },
      capability: config,
      data: { input, ...(output === undefined ? {} : { output }) },
    })

  it("warns once per path, naming the kind but never the value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    record({ settings: { key: stripeKey }, reviewed: "x" })
    record({ settings: { key: stripeKey }, reviewed: "x" })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain("billing.configure input.settings.key")
    expect(warn.mock.calls[0]?.[0]).toContain("a Stripe secret key")
    expect(JSON.stringify(warn.mock.calls)).not.toContain(stripeKey)
    warn.mockRestore()
  })

  it("checks the output, and skips a field marked secret: false", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    record({ settings: { key: "plain" }, reviewed: "ghp_" + "a".repeat(36) }, { jwt: "eyJhbGci.eyJzdWIi.c2ln" })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain("output.jwt")
    expect(warn.mock.calls[0]?.[0]).toContain("outputPolicy.secret")
    warn.mockRestore()
  })

  it("stays quiet in production", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.stubEnv("NODE_ENV", "production")
    const other = defineAction({ ...config, id: "billing.other" })
    createEvent({
      workflowId: "wf_1",
      type: "action.completed",
      actor: { kind: "user" },
      capability: other,
      data: { input: { settings: { key: stripeKey } } },
    })
    vi.unstubAllEnvs()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe("project", () => {
  const event = stored(
    createEvent({
      workflowId: "wf_1",
      type: "action.completed",
      actor: { kind: "user", id: "u1" },
      capability: updateProfile,
      data: {
        input: { name: "Ada", bio: "Mathematician", tags: ["a", "b"], nickname: "countess" },
        output: { ok: true },
      },
    }),
  )

  it("shows the user and the system everything stored, without the policy", () => {
    for (const audience of ["user", "system"] as const) {
      const projected = project(event, audience)
      expect(projected).not.toHaveProperty("policy")
      expect(projected.data).toEqual(event.data)
    }
  })

  it("applies each field's agent visibility", () => {
    expect(project(event, "agent").data).toEqual({
      input: { name: "Ada", bio: { type: "string", length: 13 }, tags: { type: "array", length: 2 } },
      output: { type: "object", keys: ["ok"] },
    })
  })

  const completed = (capability: Capability, output: unknown) =>
    stored(
      createEvent({
        workflowId: "wf_1",
        type: "action.completed",
        actor: { kind: "user" },
        capability,
        data: { input: { current: "x", reason: "leak" }, output },
      }),
    )

  it("defaults input to status, and hides the output of a user-owned action", () => {
    const projected = project(completed(changePassword, { sessionsRevoked: 3 }), "agent")
    expect(projected).not.toHaveProperty("data")
    expect(projected.redacted).toEqual(["current"])
  })

  it("shows the output of an action the agent could call itself, unless it needs confirming", () => {
    const shared = defineAction({ ...changePassword, id: "account.shared", owner: "shared", fields: {} })
    const confirmed = defineAction({ ...shared, id: "account.confirmed", confirm: true })
    expect(project(completed(shared, { n: 1 }), "agent").data).toEqual({ output: { n: 1 } })
    expect(project(completed(confirmed, { n: 1 }), "agent")).not.toHaveProperty("data")
  })

  it("lets outputPolicy open the output of a user-owned action", () => {
    const opened = defineAction({ ...changePassword, outputPolicy: { visibility: { agent: "full" } } })
    expect(project(completed(opened, { sessionsRevoked: 3 }), "agent").data).toEqual({
      output: { sessionsRevoked: 3 },
    })
  })

  it("keeps errors and reasons, and leaves out empty data", () => {
    const failed = stored(
      createEvent({
        workflowId: "wf_1",
        type: "action.failed",
        actor: { kind: "user" },
        capability: changePassword,
        data: { input: { reason: "leak" }, error: { code: "weak", message: "Too short." } },
      }),
    )
    expect(project(failed, "agent").data).toEqual({ error: { code: "weak", message: "Too short." } })

    const bare = stored(
      createEvent({
        workflowId: "wf_1",
        type: "action.requested",
        actor: { kind: "agent" },
        capability: changePassword,
        data: { input: { reason: "leak" } },
      }),
    )
    expect(project(bare, "agent")).not.toHaveProperty("data")
  })
})

describe("summarize", () => {
  it("never includes content", () => {
    expect(summarize("secret")).toEqual({ type: "string", length: 6 })
    expect(summarize(42)).toEqual({ type: "number" })
    expect(summarize(null)).toEqual({ type: "null" })
    expect(summarize({ a: "secret" })).toEqual({ type: "object", keys: ["a"] })
  })
})

describe("assertStoreContract", () => {
  it("rejects a store built for another contract", () => {
    expect(() => assertStoreContract({ contract: 3 } as unknown as ExecutionStore)).toThrow(/contract 3/)
    expect(() => assertStoreContract({ contract: 2 } as ExecutionStore)).not.toThrow()
  })

  it("tells a contract 1 store what changed", () => {
    expect(() => assertStoreContract({ contract: 1 } as unknown as ExecutionStore)).toThrow(
      /Contract 2 returns raw events/,
    )
  })
})
