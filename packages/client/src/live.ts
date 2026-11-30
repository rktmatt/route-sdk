import type { ActResponse } from "@route-sdk/core"
import { createChannel, pause, readSse, reconnectDelay } from "./sse.ts"

/**
 * A live query: each result the server pushes, starting with the current one. Iterate it once with
 * `for await`. If the connection drops, or the server closes it without an error, it reconnects, waiting 1 second
 * and doubling up to 30, and the first result after reconnecting replaces the last. It ends after a refusal, an
 * error the server ends the stream with, or on `close()`.
 */
export interface LiveQuery extends AsyncIterable<ActResponse> {
  /** Stop listening. The iteration ends. */
  close(): void
}

export interface StreamOptions {
  /** Milliseconds to wait before the reconnect numbered `attempt` (from 0). Defaults to 1 s doubling to 30 s. */
  reconnectDelay?: (attempt: number) => number
}

const failure = (code: string, message: string): ActResponse => ({ status: "error", error: { code, message } })

/** Opens a live query. `open` performs the request; its signal aborts on `close()`. */
export function openLiveQuery(
  open: (signal: AbortSignal) => Promise<Response>,
  options: StreamOptions = {},
): LiveQuery {
  const controller = new AbortController()
  const { signal } = controller
  const channel = createChannel<ActResponse>()
  const delay = options.reconnectDelay ?? reconnectDelay

  /** One connection. `retry` when it dropped or closed cleanly, `stop` when it's over. */
  async function connect(first: boolean): Promise<"retry" | "stop" | "opened-retry"> {
    let response: Response
    try {
      response = await open(signal)
    } catch {
      if (signal.aborted) return "stop"
      if (!first) return "retry"
      channel.push(failure("network_error", "The request did not reach the server."))
      return "stop"
    }

    // A refusal at open is a plain JSON answer, not a stream. A proxy's 5xx while reconnecting is worth another try.
    if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
      if (!first && response.status >= 500) return "retry"
      let body: ActResponse | undefined
      try {
        body = (await response.json()) as ActResponse
      } catch {
        body = undefined
      }
      channel.push(body ?? failure("bad_response", `Unexpected response (HTTP ${response.status}).`))
      return "stop"
    }

    // The server ends a stream it refuses to keep with an error event: closing right after one is final.
    let endedOnError = false
    try {
      for await (const message of readSse(response.body)) {
        if (message.event !== "result" && message.event !== "error") continue
        endedOnError = message.event === "error"
        try {
          channel.push(JSON.parse(message.data) as ActResponse)
        } catch {
          channel.push(failure("bad_response", "The server sent an unreadable event."))
        }
      }
    } catch {
      return signal.aborted ? "stop" : "opened-retry"
    }
    return endedOnError || signal.aborted ? "stop" : "opened-retry"
  }

  async function run(): Promise<void> {
    let attempt = 0
    for (let first = true; !signal.aborted; first = false) {
      const outcome = await connect(first)
      if (outcome === "stop") break
      // A connection that opened starts the delays over.
      if (outcome === "opened-retry") attempt = 0
      await pause(delay(attempt++), signal)
    }
    channel.end()
  }

  void run()

  const close = () => {
    controller.abort()
    channel.drop()
  }

  return { close, [Symbol.asyncIterator]: () => channel.iterator(close) }
}

/**
 * Read a live query into callbacks, for UI adapters: `onResult` for each push, `onEnd` once it stops. Returns a
 * function that closes it; after that, neither callback runs again.
 */
export function followLive(live: LiveQuery, onResult: (response: ActResponse) => void, onEnd?: () => void): () => void {
  let open = true
  void (async () => {
    for await (const response of live) {
      if (!open) return
      onResult(response)
    }
    if (open) onEnd?.()
  })()
  return () => {
    open = false
    live.close()
  }
}
