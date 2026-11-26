import type { ActResponse } from "@route-sdk/core"
import { createChannel, readSse } from "./sse.ts"

/**
 * A live query: each result the server pushes, starting with the current one. Iterate it once with
 * `for await`. It ends when the server closes the stream, after a refusal, or on `close()`.
 */
export interface LiveQuery extends AsyncIterable<ActResponse> {
  /** Stop listening. The iteration ends. */
  close(): void
}

const failure = (code: string, message: string): ActResponse => ({ status: "error", error: { code, message } })

/** Opens a live query. `open` performs the request; its signal aborts on `close()`. */
export function openLiveQuery(open: (signal: AbortSignal) => Promise<Response>): LiveQuery {
  const controller = new AbortController()
  const channel = createChannel<ActResponse>()

  async function run(): Promise<void> {
    let response: Response
    try {
      response = await open(controller.signal)
    } catch {
      if (!controller.signal.aborted) channel.push(failure("network_error", "The request did not reach the server."))
      return channel.end()
    }

    // A refusal at open is a plain JSON answer, not a stream.
    if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
      let body: ActResponse | undefined
      try {
        body = (await response.json()) as ActResponse
      } catch {
        body = undefined
      }
      channel.push(body ?? failure("bad_response", `Unexpected response (HTTP ${response.status}).`))
      return channel.end()
    }

    try {
      for await (const message of readSse(response.body)) {
        if (message.event !== "result" && message.event !== "error") continue
        try {
          channel.push(JSON.parse(message.data) as ActResponse)
        } catch {
          channel.push(failure("bad_response", "The server sent an unreadable event."))
        }
      }
    } catch {
      if (!controller.signal.aborted) channel.push(failure("network_error", "The live query lost its connection."))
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
