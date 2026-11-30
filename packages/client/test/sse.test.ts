import { describe, expect, it } from "vitest"
import { readSse } from "../src/sse.ts"

async function parse(...chunks: string[]) {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  const messages = []
  for await (const message of readSse(body)) messages.push(message)
  return messages
}

describe("readSse", () => {
  it("joins data lines with a newline, and drops only one space after the colon", async () => {
    expect(await parse("event: note\ndata: one\ndata:  two\n\n")).toEqual([{ event: "note", data: "one\n two" }])
  })

  it("accepts CR, LF and CRLF line endings, even a CRLF split across chunks", async () => {
    expect(await parse("data: a\r\r", "data: b\r", "\n\r\n", "data: c\n\n")).toEqual([
      { event: "message", data: "a" },
      { event: "message", data: "b" },
      { event: "message", data: "c" },
    ])
  })

  it("skips comments", async () => {
    expect(await parse(": heartbeat\n\ndata: x\n\n")).toEqual([{ event: "message", data: "x" }])
  })
})
