/** Where a stream's `start` function writes. */
export interface SseSink {
  /** Send one event. `data` is serialized as JSON. Does nothing once the stream is closed. */
  send(event: string, data: unknown): void
  /** End the stream from the server side. */
  close(): void
  /** Aborts when the stream ends, from either side. */
  readonly signal: AbortSignal
}

export interface SseOptions {
  /** Comment sent to keep proxies from closing an idle stream. Defaults to 15 s. */
  heartbeatMs?: number
  /** The request's signal: the stream ends when the client goes away. */
  signal?: AbortSignal
  /**
   * Bytes the stream may hold for a client that isn't reading. Past it the stream ends, rather than growing in
   * the server's memory. Defaults to 1 MB.
   */
  maxBufferedBytes?: number
}

/**
 * A `text/event-stream` response. `start` runs once the stream is open and may return a cleanup function,
 * which runs exactly once when the stream ends, whoever ends it.
 */
export function sseStream(
  start: (sink: SseSink) => void | (() => void) | Promise<void | (() => void)>,
  options: SseOptions = {},
): Response {
  const encoder = new TextEncoder()
  const ended = new AbortController()
  let cleanup: (() => void) | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined

  const write = (text: string) => {
    if (ended.signal.aborted || !controller) return
    try {
      controller.enqueue(encoder.encode(text))
      // A client that stopped reading: end the stream instead of queueing without bound.
      if ((controller.desiredSize ?? 0) < 0) end()
    } catch {
      end()
    }
  }

  function end(): void {
    if (ended.signal.aborted) return
    ended.abort()
    clearInterval(heartbeat)
    options.signal?.removeEventListener("abort", end)
    try {
      cleanup?.()
    } finally {
      try {
        controller?.close()
      } catch {
        // Already closed or errored by the consumer.
      }
    }
  }

  const sink: SseSink = {
    send(event, data) {
      // No `id:` line: clients resume with their own cursor (a workflow's `after=seq`), not Last-Event-ID.
      write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    },
    close: end,
    signal: ended.signal,
  }

  const body = new ReadableStream<Uint8Array>(
    {
      async start(streamController) {
        controller = streamController
        if (options.signal?.aborted) return end()
        options.signal?.addEventListener("abort", end, { once: true })
        // Flushes the headers through proxies that wait for the first bytes.
        write(": open\n\n")
        heartbeat = setInterval(() => write(": ping\n\n"), options.heartbeatMs ?? 15_000)
        let returned: void | (() => void)
        try {
          returned = await start(sink)
        } catch (error) {
          console.error("Route SDK: a stream failed to start.", error)
          return end()
        }
        if (typeof returned === "function") {
          if (ended.signal.aborted) returned()
          else cleanup = returned
        }
      },
      cancel: end,
    },
    new ByteLengthQueuingStrategy({ highWaterMark: options.maxBufferedBytes ?? 1024 * 1024 }),
  )

  return new Response(body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      // Nginx buffers responses by default, which would hold events back.
      "x-accel-buffering": "no",
    },
  })
}
