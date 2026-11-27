import { describe, expect, it } from "vitest"
import { z } from "zod"
import { authorize, defineAction, type Owner, type Principal } from "../src/index.ts"

const make = (owner: Owner, extra: { confirm?: boolean; allowed?: boolean } = {}) =>
  defineAction({
    id: "test.capability",
    description: "x",
    input: z.object({}),
    owner,
    ...(extra.confirm ? { confirm: true } : {}),
    permission: () => extra.allowed ?? true,
    handler: () => null,
  })

const as = (actor: Principal["actor"]): Principal => ({ authenticated: true, userId: "u1", actor })

describe("authorize", () => {
  it.each([
    ["user", "agent", { type: "handoff", reason: "user-owned" }],
    ["user", "user", { type: "execute" }],
    ["shared", "agent", { type: "execute" }],
    ["shared", "user", { type: "execute" }],
    ["agent", "agent", { type: "execute" }],
    ["agent", "user", { type: "forbidden", reason: "not-owner" }],
    ["system", "agent", { type: "forbidden", reason: "system-owned" }],
    ["system", "user", { type: "forbidden", reason: "system-owned" }],
  ] as const)("owner %s, actor %s", async (owner, actor, expected) => {
    expect(await authorize(make(owner), as(actor))).toEqual(expected)
  })

  it("checks permission before ownership", async () => {
    expect(await authorize(make("user", { allowed: false }), as("agent"))).toEqual({
      type: "forbidden",
      reason: "permission",
    })
  })

  it("hands confirm actions to a human only when an agent calls them", async () => {
    expect(await authorize(make("shared", { confirm: true }), as("agent"))).toEqual({
      type: "handoff",
      reason: "confirm",
    })
    expect(await authorize(make("shared", { confirm: true }), as("user"))).toEqual({ type: "execute" })
  })

  it("refuses system-owned actions before checking permission", async () => {
    expect(await authorize(make("system", { allowed: false }), as("user"))).toEqual({
      type: "forbidden",
      reason: "system-owned",
    })
  })

  it("asks for confirmation when an agent calls its own confirm action", async () => {
    expect(await authorize(make("agent", { confirm: true }), as("agent"))).toEqual({
      type: "handoff",
      reason: "confirm",
    })
  })

  it("reports user-owned, not confirm, when an agent calls a user-owned confirm action", async () => {
    expect(await authorize(make("user", { confirm: true }), as("agent"))).toEqual({
      type: "handoff",
      reason: "user-owned",
    })
  })
})
