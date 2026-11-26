import { createWorkflowFold, type ActResponse, type ProjectedEvent, type WorkflowState } from "@route-sdk/core"
import { createChannel, readSse } from "./sse.ts"

/** A followed workflow. Iterate it for each new event; `state` is always current. */
export interface WorkflowHandle extends AsyncIterable<ProjectedEvent> {
  readonly state: WorkflowState
  /** Resolves with the state after the next event, or the current state if the stream has ended. */
  changed(): Promise<WorkflowState>
  /** True once the stream has ended, from either side. */
  readonly closed: boolean
  close(): void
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
