import { describe, expect, expectTypeOf, it } from "vitest"
import { z } from "zod"
import { defineAction, defineWorkflow, isWorkflow, toManifestEntry, type WorkflowContext } from "../src/index.ts"

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ next: z.string() }),
  permission: () => true,
  handler: () => ({ sessionsRevoked: 3 }),
})

const secure = defineWorkflow({
  id: "account.secure",
  description: "Secure the account.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  async run(_input, wf) {
    const { sessionsRevoked } = await wf.handoff(changePassword)
    return { sessionsRevoked }
  },
})

describe("defineWorkflow", () => {
  it("is an action with a workflow, closed by default like any capability", () => {
    expect(secure.kind).toBe("action")
    expect(isWorkflow(secure)).toBe(true)
    expect(isWorkflow(changePassword)).toBe(false)
    const closed = defineWorkflow({
      id: "account.other",
      description: "x",
      input: z.object({}),
      permission: () => true,
      run: async () => null,
    })
    expect(closed.owner).toBe("user")
  })

  it("is listed as a workflow", () => {
    expect(toManifestEntry(secure).workflow).toBe(true)
    expect("workflow" in toManifestEntry(changePassword)).toBe(false)
  })

  it("can't run without the server's engine", () => {
    expect(() => secure.handler({}, { principal: { authenticated: true, actor: "user" }, ctx: undefined })).toThrow(
      /needs a store/,
    )
  })

  it("types step inputs and outputs from the capability", () => {
    const step = (wf: WorkflowContext) => wf.act(changePassword, { next: "x" })
    expectTypeOf<Awaited<ReturnType<typeof step>>>().toEqualTypeOf<{ sessionsRevoked: number }>()
    const handedOff = (wf: WorkflowContext) => wf.handoff(changePassword)
    expectTypeOf<Awaited<ReturnType<typeof handedOff>>>().toEqualTypeOf<{ sessionsRevoked: number }>()
    // @ts-expect-error -- the input must match the capability's schema.
    const wrong = (wf: WorkflowContext) => wf.act(changePassword, { nope: 1 })
    expect(wrong).toBeTypeOf("function")
  })
})
