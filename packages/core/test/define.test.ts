import { describe, expect, it } from "vitest"
import { z } from "zod"
import { defineAction, defineQuery } from "../src/index.ts"

describe("defineAction", () => {
  it("defaults owner to user so new capabilities are closed to agents", () => {
    const action = defineAction({
      id: "account.change-password",
      description: "Change the signed-in user's password.",
      input: z.object({ current: z.string(), next: z.string() }),
      fields: { current: { secret: true }, next: { secret: true } },
      permission: ({ principal }) => principal.authenticated,
      handler: () => ({ sessionsRevoked: 0 }),
    })

    expect(action.kind).toBe("action")
    expect(action.owner).toBe("user")
  })

  it("rejects ids that are not dotted kebab-case", () => {
    expect(() =>
      defineQuery({
        id: "ChangePassword",
        description: "x",
        input: z.object({}),
        permission: () => true,
        handler: () => null,
      }),
    ).toThrow(TypeError)
  })

  it("reserves route. ids for Route SDK", () => {
    expect(() =>
      defineAction({
        id: "route.grant",
        description: "x",
        input: z.object({}),
        permission: () => true,
        handler: () => null,
      }),
    ).toThrow(/reserved/)
  })
})
