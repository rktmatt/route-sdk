/** One server-sent event. Comments (heartbeats) are skipped. */
export interface SseMessage {
  event: string
  data: string
}

/** Reads server-sent events off a response body. Throws if the connection breaks. */
export async function* readSse(body: NonNullable<Response["body"]>): AsyncGenerator<SseMessage> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      buffer += value.replaceAll("\r\n", "\n")
      let boundary = buffer.indexOf("\n\n")
      while (boundary >= 0) {
        let event = "message"
        let data = ""
        for (const line of buffer.slice(0, boundary).split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim()
          else if (line.startsWith("data:")) data += line.slice(5).trimStart()
        }
        buffer = buffer.slice(boundary + 2)
        if (data) yield { event, data }
        boundary = buffer.indexOf("\n\n")
      }
    }
  } finally {
    reader.releaseLock()
  }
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
