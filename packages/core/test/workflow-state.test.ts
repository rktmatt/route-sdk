import { describe, expect, it } from "vitest"
import { createWorkflowFold, type ProjectedEvent } from "../src/index.ts"

let seq = 0
const event = (type: ProjectedEvent["type"], extra: Partial<ProjectedEvent> = {}): ProjectedEvent => ({
  id: `e${++seq}`,
  workflowId: "wf_1",
  seq,
  at: "2026-11-25T00:00:00.000Z",
  actor: { kind: "user", id: "u1" },
  type,
  ...extra,
})

describe("createWorkflowFold", () => {
  it("follows a single handoff to its end", () => {
    const fold = createWorkflowFold("wf_1")
    fold.apply(event("action.requested", { actor: { kind: "agent" }, capability: "account.change-password" }))
    fold.apply(event("handoff.opened", { capability: "account.change-password", data: { reason: "user-owned" } }))
    expect(fold.state).toMatchObject({
      status: "waiting",
      waitingOn: [{ capability: "account.change-password", reason: "user-owned" }],
    })

    fold.apply(event("action.completed", { capability: "account.change-password", data: { output: { n: 3 } } }))
    fold.apply(event("handoff.completed", { capability: "account.change-password" }))
    expect(fold.state).toEqual({ workflowId: "wf_1", status: "completed", waitingOn: [], output: { n: 3 }, seq: 4 })
  })

  it("follows a defined workflow", () => {
    const fold = createWorkflowFold("wf_1")
    fold.apply(event("workflow.started", { capability: "account.recover" }))
    expect(fold.state.status).toBe("running")
    fold.apply(event("handoff.opened", { capability: "account.change-password" }))
    fold.apply(event("handoff.completed", { capability: "account.change-password" }))
    expect(fold.state.status).toBe("running")
    fold.apply(event("workflow.failed", { data: { error: { code: "refused", message: "No." } } }))
    expect(fold.state).toMatchObject({ status: "failed", error: { code: "refused", message: "No." } })
  })
})
