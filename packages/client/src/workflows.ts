import { createWorkflowFold, type ActResponse, type ProjectedEvent, type WorkflowState } from "@route-sdk/core"
import type { StreamOptions } from "./live.ts"
import { createChannel, pause, readSse, reconnectDelay } from "./sse.ts"

type ActError = Extract<ActResponse, { status: "error" }>["error"]

/** A followed workflow. Iterate it for each new event; `state` is always current. */
export interface WorkflowHandle extends AsyncIterable<ProjectedEvent> {
  readonly state: WorkflowState
  /** Resolves with the state after the next event, or the current state if the stream has ended. */
  changed(): Promise<WorkflowState>
  /** True once the stream has ended for good, from either side. */
  readonly closed: boolean
  /** Why the server ended the stream, such as a grant that was revoked. */
  readonly error: ActError | undefined
  close(): void
}

export interface WorkflowStreamOptions extends StreamOptions {
  /** Every event, with `live` false for the past ones read before `ready`. */
  onEvent?: (event: ProjectedEvent, live: boolean) => void
  /** Called once when the stream ends for good. */
  onEnd?: () => void
}

/** The error in a refusal, or a generic one. */
async function refusalOf(response: Response, workflowId: string): Promise<ActError> {
  try {
    const body = (await response.json()) as ActResponse
    if (body.status === "error") return body.error
  } catch {}
  return { code: "bad_response", message: `Could not follow workflow "${workflowId}" (HTTP ${response.status}).` }
}

/**
 * Follow a workflow's event stream. Resolves once the past events are in (`event: ready`), and rejects if the
 * stream can't be opened. `open` gets the last `seq` seen: after a drop, the stream reconnects from there, waiting
 * 1 second and doubling up to 30. It ends for good on an `event: error`, a refusal, or `close()`.
 */
export async function openWorkflow(
  workflowId: string,
  open: (signal: AbortSignal, after: number) => Promise<Response>,
  options: WorkflowStreamOptions = {},
): Promise<WorkflowHandle> {
  const controller = new AbortController()
  const { signal } = controller
  const fold = createWorkflowFold(workflowId)
  const channel = createChannel<ProjectedEvent>()
  const delay = options.reconnectDelay ?? reconnectDelay
  let changeWaiters: ((state: WorkflowState) => void)[] = []
  let error: ActError | undefined
  let ended = false

  const settle = () => {
    for (const waiter of changeWaiters) waiter(fold.state)
    changeWaiters = []
  }
  const end = () => {
    if (ended) return
    ended = true
    channel.end()
    settle()
    options.onEnd?.()
  }
  const close = () => {
    controller.abort()
    channel.drop()
    end()
  }

  /** Reads one connection. `retry` when it dropped or closed without an error, `stop` when it's over. */
  async function read(
    body: NonNullable<Response["body"]>,
    live: boolean,
    ready: () => void,
  ): Promise<"retry" | "stop"> {
    try {
      for await (const message of readSse(body)) {
        if (message.event === "ready") {
          live = true
          ready()
        } else if (message.event === "error") {
          const response = JSON.parse(message.data) as ActResponse
          if (response.status === "error") error = response.error
          return "stop"
        } else if (message.event === "event") {
          const event = JSON.parse(message.data) as ProjectedEvent
          fold.apply(event)
          options.onEvent?.(event, live)
          if (live) {
            channel.push(event)
            settle()
          }
        }
      }
    } catch {
      // A dropped connection, or an unreadable event: try again from the last seq.
    }
    return signal.aborted ? "stop" : "retry"
  }

  const response = await open(signal, 0)
  const body = response.headers.get("content-type")?.includes("text/event-stream") ? response.body : null
  if (!body) throw new Error((await refusalOf(response, workflowId)).message)

  let opened = false
  await new Promise<void>((resolve, reject) => {
    const ready = () => {
      opened = true
      resolve()
    }
    void (async () => {
      let outcome = await read(body, false, ready)
      if (!opened) {
        reject(
          error
            ? new Error(error.message)
            : new Error(`The stream of workflow "${workflowId}" ended before it was ready.`),
        )
        return end()
      }
      // Events after the last seq happened while we were away: they are new, so read them as live.
      for (let attempt = 0; outcome === "retry";) {
        await pause(delay(attempt++), signal)
        if (signal.aborted) break
        let next: Response
        try {
          next = await open(signal, fold.state.seq)
        } catch {
          continue
        }
        if (!next.headers.get("content-type")?.includes("text/event-stream") || !next.body) {
          if (next.status >= 500) continue
          error = await refusalOf(next, workflowId)
          break
        }
        attempt = 0
        outcome = await read(next.body, true, () => {})
      }
      end()
    })()
  })

  return {
    get state() {
      return fold.state
    },
    get closed() {
      return ended
    },
    get error() {
      return error
    },
    changed: () => (ended ? Promise.resolve(fold.state) : new Promise((resolve) => changeWaiters.push(resolve))),
    close,
    [Symbol.asyncIterator]: () => channel.iterator(close),
  }
}
