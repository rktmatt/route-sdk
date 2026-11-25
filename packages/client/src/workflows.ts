import type { ActResponse, ProjectedEvent } from "@route-sdk/core"
import { createChannel, readSse } from "./sse.ts"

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

/** A followed workflow. Iterate it for each new event; `state` is always current. */
export interface WorkflowHandle extends AsyncIterable<ProjectedEvent> {
  readonly state: WorkflowState
  /** Resolves with the state after the next event, or the current state if the stream has ended. */
  changed(): Promise<WorkflowState>
  /** True once the stream has ended, from either side. */
  readonly closed: boolean
  close(): void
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

/**
 * Follow a workflow's event stream. Resolves once the past events are in (`event: ready`), and rejects if the
 * stream can't be opened. `onEvent` sees every event, with `live` false for the past ones.
 */
export async function openWorkflow(
  workflowId: string,
  open: (signal: AbortSignal) => Promise<Response>,
  onEvent?: (event: ProjectedEvent, live: boolean) => void,
): Promise<WorkflowHandle> {
  const controller = new AbortController()
  const fold = createWorkflowFold(workflowId)
  const channel = createChannel<ProjectedEvent>()
  let changeWaiters: ((state: WorkflowState) => void)[] = []
  let live = false

  const settle = () => {
    for (const waiter of changeWaiters) waiter(fold.state)
    changeWaiters = []
  }
  const end = () => {
    channel.end()
    settle()
  }
  const close = () => {
    controller.abort()
    channel.drop()
    settle()
  }

  const response = await open(controller.signal)
  if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
    let message = `Could not follow workflow "${workflowId}" (HTTP ${response.status}).`
    try {
      const body = (await response.json()) as ActResponse
      if (body.status === "error") message = body.error.message
    } catch {}
    throw new Error(message)
  }
  const body = response.body

  await new Promise<void>((resolve, reject) => {
    void (async () => {
      try {
        for await (const message of readSse(body)) {
          if (message.event === "ready") {
            live = true
            resolve()
            continue
          }
          if (message.event !== "event") continue
          const event = JSON.parse(message.data) as ProjectedEvent
          fold.apply(event)
          onEvent?.(event, live)
          if (live) {
            channel.push(event)
            settle()
          }
        }
        if (!live) reject(new Error(`The stream of workflow "${workflowId}" ended before it was ready.`))
      } catch (error) {
        if (!live && !controller.signal.aborted) reject(error instanceof Error ? error : new Error(String(error)))
      }
      end()
    })()
  })

  return {
    get state() {
      return fold.state
    },
    get closed() {
      return channel.ended
    },
    changed: () =>
      channel.ended ? Promise.resolve(fold.state) : new Promise((resolve) => changeWaiters.push(resolve)),
    close,
    [Symbol.asyncIterator]: () => channel.iterator(close),
  }
}
