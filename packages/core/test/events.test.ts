import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  assertStoreContract,
  createEvent,
  defineAction,
  project,
  summarize,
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

  it("defaults input to status and output to full", () => {
    const projected = project(
      stored(
        createEvent({
          workflowId: "wf_1",
          type: "action.completed",
          actor: { kind: "user" },
          capability: changePassword,
          data: { input: { current: "x", reason: "leak" }, output: { sessionsRevoked: 3 } },
        }),
      ),
      "agent",
    )
    expect(projected.data).toEqual({ output: { sessionsRevoked: 3 } })
    expect(projected.redacted).toEqual(["current"])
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
    expect(() => assertStoreContract({ contract: 2 } as unknown as ExecutionStore)).toThrow(/contract 2/)
    expect(() => assertStoreContract({ contract: 1 } as ExecutionStore)).not.toThrow()
  })
})
