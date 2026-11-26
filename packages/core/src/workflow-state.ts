import type { ActResponse } from "./protocol.ts"
import type { ProjectedEvent } from "./events.ts"

type Reason = Extract<ActResponse, { status: "handoff" }>["reason"]

/** A workflow as the agent may see it, folded from its projected events. */
export interface WorkflowState {
  workflowId: string
  /** `waiting`: a handoff is open. `running`: a defined workflow between steps. */
  status: "running" | "waiting" | "completed" | "failed"
  /** Handoffs the person hasn't finished yet. */
  waitingOn: { capability: string; reason: Reason }[]
  /** The workflow's output, or for a single handoff the output of the person's call, as far as the agent may see it. */
  output?: unknown
  error?: { code: string; message: string }
  /** The last event folded in. */
  seq: number
}

/** Folds projected events into a `WorkflowState`. */
export function createWorkflowFold(workflowId: string): {
  apply(event: ProjectedEvent): void
  readonly state: WorkflowState
} {
  let defined = false
  let closedHandoffs = 0
  let lastOutput: unknown
  let outcome: Pick<WorkflowState, "output" | "error"> & { done?: "completed" | "failed" } = {}
  const waitingOn: WorkflowState["waitingOn"] = []
  let seq = 0

  return {
    apply(event) {
      seq = Math.max(seq, event.seq)
      switch (event.type) {
        case "workflow.started":
          defined = true
          break
        case "handoff.opened":
          if (event.capability) {
            waitingOn.push({
              capability: event.capability,
              reason: event.data?.reason === "confirm" ? "confirm" : "user-owned",
            })
          }
          break
        case "handoff.completed": {
          const index = waitingOn.findIndex((open) => open.capability === event.capability)
          if (index >= 0) waitingOn.splice(index, 1)
          closedHandoffs++
          break
        }
        case "action.completed":
          if (event.data && "output" in event.data) lastOutput = event.data.output
          break
        case "workflow.completed":
          outcome = {
            done: "completed",
            ...(event.data && "output" in event.data ? { output: event.data.output } : {}),
          }
          break
        case "workflow.failed":
          outcome = { done: "failed", ...(event.data?.error ? { error: event.data.error } : {}) }
          break
        case "action.requested":
        case "action.failed":
          break
      }
    },
    get state(): WorkflowState {
      const base = { workflowId, waitingOn: waitingOn.map((open) => ({ ...open })), seq }
      if (outcome.done) {
        const { done, ...rest } = outcome
        return { ...base, status: done, ...rest }
      }
      if (waitingOn.length) return { ...base, status: "waiting" }
      // A workflow that only recorded a handoff is over once the person finished it.
      if (!defined && closedHandoffs > 0) {
        return { ...base, status: "completed", ...(lastOutput !== undefined ? { output: lastOutput } : {}) }
      }
      return { ...base, status: "running" }
    },
  }
}
