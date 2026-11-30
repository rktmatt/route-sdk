import { describe, expect, it, vi } from "vitest"
import { sseStream, type SseSink } from "../src/index.ts"

const text = (response: Response) => response.text()

describe("sseStream", () => {
  it("sends events without id lines", async () => {
    const response = sseStream((sink) => {
      sink.send("result", { a: 1 })
      sink.close()
    })
    const body = await text(response)
    expect(body).toContain('event: result\ndata: {"a":1}\n\n')
    expect(body).not.toMatch(/^id:/m)
  })

  it("ends a stream whose client stopped reading, past the buffer limit", async () => {
    let sink: SseSink | undefined
    const cleanup = vi.fn()
    const response = sseStream(
      (s) => {
        sink = s
        return cleanup
      },
      { maxBufferedBytes: 100 },
    )
    await vi.waitFor(() => expect(sink).toBeDefined())
    sink!.send("result", { padding: "x".repeat(200) })
    expect(sink!.signal.aborted).toBe(true)
    expect(cleanup).toHaveBeenCalledOnce()
    await response.body?.cancel()
  })

  it("ends the stream when start throws", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const response = sseStream(() => {
      throw new Error("store down")
    })
    expect(await text(response)).toBe(": open\n\n")
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})
