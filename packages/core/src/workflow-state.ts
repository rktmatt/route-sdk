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
  /** For a workflow of plain calls: how its last call ended, once it has. */
  let lastCall:
    | { done: "completed"; output?: unknown }
    | { done: "failed"; error?: NonNullable<WorkflowState["error"]> }
    | undefined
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
          break
        }
        case "action.requested":
          lastCall = undefined
          break
        case "action.completed":
          lastCall = {
            done: "completed",
            ...(event.data && "output" in event.data ? { output: event.data.output } : {}),
          }
          break
        case "action.failed":
          lastCall = { done: "failed", ...(event.data?.error ? { error: event.data.error } : {}) }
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
      }
    },
    get state(): WorkflowState {
      const base = { workflowId, waitingOn: waitingOn.map((open) => ({ ...open })), seq }
      if (outcome.done) {
        const { done, ...rest } = outcome
        return { ...base, status: done, ...rest }
      }
      if (waitingOn.length) return { ...base, status: "waiting" }
      // Plain calls, with or without a handoff, are over once the last one ended and nothing waits on the person.
      if (!defined && lastCall) {
        const { done, ...rest } = lastCall
        return { ...base, status: done, ...rest }
      }
      return { ...base, status: "running" }
    },
  }
}
