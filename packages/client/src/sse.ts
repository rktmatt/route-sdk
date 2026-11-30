/** One server-sent event. Comments (heartbeats) are skipped. */
export interface SseMessage {
  event: string
  data: string
}

/**
 * Reads server-sent events off a response body, as the SSE spec parses them: lines end with CRLF, LF or CR, `data:`
 * lines join with a newline, and one space after the colon is dropped. Throws if the connection breaks.
 */
export async function* readSse(body: NonNullable<Response["body"]>): AsyncGenerator<SseMessage> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  // A chunk ending in CR may be half of a CRLF: wait for the next one.
  let carry = ""
  const field = (line: string, name: string) => {
    const value = line.slice(name.length + 1)
    return value.startsWith(" ") ? value.slice(1) : value
  }
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      const text = carry + value
      carry = text.endsWith("\r") ? "\r" : ""
      buffer += (carry ? text.slice(0, -1) : text).replaceAll(/\r\n?/g, "\n")
      let boundary = buffer.indexOf("\n\n")
      while (boundary >= 0) {
        let event = "message"
        const data: string[] = []
        for (const line of buffer.slice(0, boundary).split("\n")) {
          if (line.startsWith("event:")) event = field(line, "event")
          else if (line.startsWith("data:")) data.push(field(line, "data"))
        }
        buffer = buffer.slice(boundary + 2)
        if (data.length) yield { event, data: data.join("\n") }
        boundary = buffer.indexOf("\n\n")
      }
    }
  } finally {
    reader.releaseLock()
  }
}

/** Waits before reconnecting a stream: 1 second, doubling up to 30. */
export const reconnectDelay = (attempt: number): number => Math.min(1000 * 2 ** attempt, 30_000)

/** Resolves after `ms`, or at once when `signal` aborts. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    signal.addEventListener("abort", done, { once: true })
    function done() {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }
  })
}

/** A push-based async iterable: values pushed before anyone reads them wait in order. */
export interface Channel<T> {
  push(value: T): void
  /** Ends the iteration once queued values are read. */
  end(): void
  /** Ends it now, dropping queued values. */
  drop(): void
  readonly ended: boolean
  iterator(onReturn: () => void): AsyncIterator<T>
}

export function createChannel<T>(): Channel<T> {
  const queue: T[] = []
  const waiting: ((result: IteratorResult<T>) => void)[] = []
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    for (const waiter of waiting.splice(0)) waiter({ value: undefined, done: true })
  }
  return {
    push(value) {
      if (ended) return
      const waiter = waiting.shift()
      if (waiter) waiter({ value, done: false })
      else queue.push(value)
    },
    end,
    drop() {
      queue.length = 0
      end()
    },
    get ended() {
      return ended
    },
    iterator: (onReturn) => ({
      next: () => {
        if (queue.length) return Promise.resolve({ value: queue.shift() as T, done: false })
        if (ended) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => waiting.push(resolve))
      },
      return: () => {
        onReturn()
        return Promise.resolve({ value: undefined, done: true })
      },
    }),
  }
}
