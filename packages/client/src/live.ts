import type { ActResponse } from "@route-sdk/core"

/**
 * A live query: each result the server pushes, starting with the current one. Iterate it once with
 * `for await`. It ends when the server closes the stream, after a refusal, or on `close()`.
 */
export interface LiveQuery extends AsyncIterable<ActResponse> {
  /** Stop listening. The iteration ends. */
  close(): void
}

const failure = (code: string, message: string): ActResponse => ({ status: "error", error: { code, message } })

/** Parses one SSE block into its event name and JSON data. Comments and unknown events give `undefined`. */
function parseBlock(block: string): ActResponse | undefined {
  let event = "message"
  let data = ""
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim()
    else if (line.startsWith("data:")) data += line.slice(5).trimStart()
  }
  if ((event !== "result" && event !== "error") || !data) return undefined
  try {
    return JSON.parse(data) as ActResponse
  } catch {
    return failure("bad_response", "The server sent an unreadable event.")
  }
}

/** Opens a live query. `open` performs the request; its signal aborts on `close()`. */
export function openLiveQuery(open: (signal: AbortSignal) => Promise<Response>): LiveQuery {
  const controller = new AbortController()
  const queue: ActResponse[] = []
  const waiting: ((result: IteratorResult<ActResponse>) => void)[] = []
  let finished = false

  const push = (value: ActResponse) => {
    if (finished) return
    const waiter = waiting.shift()
    if (waiter) waiter({ value, done: false })
    else queue.push(value)
  }
  const finish = () => {
    if (finished) return
    finished = true
    for (const waiter of waiting.splice(0)) waiter({ value: undefined, done: true })
  }

  async function run(): Promise<void> {
    let response: Response
    try {
      response = await open(controller.signal)
    } catch {
      if (!controller.signal.aborted) push(failure("network_error", "The request did not reach the server."))
      return finish()
    }

    // A refusal at open is a plain JSON answer, not a stream.
    if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
      let body: ActResponse | undefined
      try {
        body = (await response.json()) as ActResponse
      } catch {
        body = undefined
      }
      push(body ?? failure("bad_response", `Unexpected response (HTTP ${response.status}).`))
      return finish()
    }

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ""
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value.replaceAll("\r\n", "\n")
        let boundary = buffer.indexOf("\n\n")
        while (boundary >= 0) {
          const event = parseBlock(buffer.slice(0, boundary))
          buffer = buffer.slice(boundary + 2)
          if (event) push(event)
          boundary = buffer.indexOf("\n\n")
        }
      }
    } catch {
      if (!controller.signal.aborted) push(failure("network_error", "The live query lost its connection."))
    }
    finish()
  }

  void run()

  const close = () => {
    controller.abort()
    queue.length = 0
    finish()
  }

  return {
    close,
    [Symbol.asyncIterator]: () => ({
      next: () => {
        const value = queue.shift()
        if (value) return Promise.resolve({ value, done: false })
        if (finished) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => waiting.push(resolve))
      },
      return: () => {
        close()
        return Promise.resolve({ value: undefined, done: true })
      },
    }),
  }
}
