import type { Capability, Owner, Principal } from "./define.ts"

export type Decision =
  | { type: "execute" }
  | { type: "handoff"; reason: "user-owned" | "confirm" }
  | { type: "forbidden"; reason: "permission" | "system-owned" | "not-owner" }

const ADMITS: Record<Owner, readonly Principal["actor"][]> = {
  agent: ["agent"],
  user: ["user"],
  shared: ["agent", "user"],
  system: [],
}

/**
 * Decide what happens when `principal` calls `capability` over HTTP (docs/design/001 §6):
 * 1. system-owned capabilities are never callable from outside.
 * 2. permission: may this principal use the capability at all?
 * 3. ownership: may this actor kind perform it, or must a human take over?
 */
export async function authorize(capability: Capability, principal: Principal): Promise<Decision> {
  if (capability.owner === "system") return { type: "forbidden", reason: "system-owned" }
  if (!(await capability.permission({ principal }))) return { type: "forbidden", reason: "permission" }

  if (!ADMITS[capability.owner].includes(principal.actor)) {
    if (capability.owner === "user" && principal.actor === "agent") return { type: "handoff", reason: "user-owned" }
    return { type: "forbidden", reason: "not-owner" }
  }

  if (capability.kind === "action" && capability.confirm && principal.actor === "agent") {
    return { type: "handoff", reason: "confirm" }
  }

  return { type: "execute" }
}
