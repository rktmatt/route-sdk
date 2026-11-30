import { describe, expect, it, vi } from "vitest"
import { createRouteRuntime, followLive, type RouteEvent } from "../src/index.ts"
import { fakeUi } from "./helpers.ts"

/** A server stream the test writes to. */
function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) })
  return {
    response: new Response(body, { headers: { "content-type": "text/event-stream" } }),
    send: (event: string, data: unknown) =>
      controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)),
    raw: (text: string) => controller.enqueue(encoder.encode(text)),
    end: () => controller.close(),
    fail: () => controller.error(new Error("reset")),
  }
}

function setup(answer: () => Response | Promise<Response>) {
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => answer())
  const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
  return { fetch, runtime }
}

describe("live queries", () => {
  it("yields the first result and each push", async () => {
    const server = stream()
    const { fetch, runtime } = setup(() => server.response)
    const live = runtime.live("account.profile", { field: "name" }, { actor: "user" })
    const iterator = live[Symbol.asyncIterator]()

    server.raw(": open\n\n")
    server.send("result", { status: "ok", output: { name: "Ada" } })
    expect(await iterator.next()).toEqual({ value: { status: "ok", output: { name: "Ada" } }, done: false })

    // Split across chunks, like a real network.
    server.raw('event: result\ndata: {"status":"ok",')
    server.raw('"output":{"name":"Grace"}}\n\n')
    expect((await iterator.next()).value).toEqual({ status: "ok", output: { name: "Grace" } })

    server.end()
    expect(await iterator.next()).toEqual({ value: undefined, done: true })

    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe("/_route/live/account.profile")
    expect(init?.method).toBe("POST")
    expect(init?.body).toBe('{"input":{"field":"name"}}')
    expect(new Headers(init!.headers).get("route-actor")).toBe("user")
  })

  it("yields a refusal at open once, then ends", async () => {
    const { runtime } = setup(() =>
      Response.json({ status: "error", error: { code: "forbidden", message: "No." } }, { status: 403 }),
    )
    const results = []
    for await (const result of runtime.live("account.profile", {}, { actor: "user" })) results.push(result)
    expect(results).toEqual([{ status: "error", error: { code: "forbidden", message: "No." } }])
  })

  it("yields an error event, then ends when the server closes", async () => {
    const server = stream()
    const { runtime } = setup(() => server.response)
    const results: unknown[] = []
    const done = (async () => {
      for await (const result of runtime.live("account.profile", {}, { actor: "user" })) results.push(result)
    })()
    server.send("result", { status: "ok", output: 1 })
    server.send("error", { status: "error", error: { code: "forbidden", message: "Signed out." } })
    server.end()
    await done
    expect(results).toEqual([
      { status: "ok", output: 1 },
      { status: "error", error: { code: "forbidden", message: "Signed out." } },
    ])
  })

  it("reports a lost connection", async () => {
    const server = stream()
    const { runtime } = setup(() => server.response)
    const iterator = runtime.live("account.profile", {}, { actor: "user" })[Symbol.asyncIterator]()
    server.fail()
    expect((await iterator.next()).value).toMatchObject({ status: "error", error: { code: "network_error" } })
    expect((await iterator.next()).done).toBe(true)
  })

  it("aborts the request on close and ends the iteration", async () => {
    const server = stream()
    const { fetch, runtime } = setup(() => server.response)
    const live = runtime.live("account.profile", {}, { actor: "user" })
    const iterator = live[Symbol.asyncIterator]()
    const pending = iterator.next()

    live.close()

    expect(await pending).toEqual({ value: undefined, done: true })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect((fetch.mock.calls[0]![1]!.signal as AbortSignal).aborted).toBe(true)
  })

  it("lets the agent subscribe, as the agent", async () => {
    const server = stream()
    const { fetch, runtime } = setup(() => server.response)
    const events: RouteEvent[] = []
    runtime.agent.onEvent((event) => events.push(event))

    const live = runtime.agent.query({ capability: "account.profile", live: true })
    server.send("result", { status: "ok", output: 1 })
    for await (const result of live) {
      expect(result).toEqual({ status: "ok", output: 1 })
      break
    }

    expect(new Headers(fetch.mock.calls[0]![1]!.headers).get("route-actor")).toBe("agent")
    expect(events).toEqual([
      { type: "agent.called", method: "query", target: "account.profile", outcome: "live", ms: 0 },
    ])
  })
})

describe("followLive", () => {
  it("calls back for each push, then once at the end", async () => {
    const server = stream()
    const { runtime } = setup(() => server.response)
    const results: unknown[] = []
    const ended = vi.fn()
    followLive(runtime.live("account.profile", {}, { actor: "user" }), (r) => results.push(r), ended)
    server.send("result", { status: "ok", output: 1 })
    await vi.waitFor(() => expect(results).toEqual([{ status: "ok", output: 1 }]))
    server.end()
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce())
  })

  it("stops calling back once closed, and aborts the request", async () => {
    const server = stream()
    const { fetch, runtime } = setup(() => server.response)
    const onResult = vi.fn()
    const ended = vi.fn()
    const stop = followLive(runtime.live("account.profile", {}, { actor: "user" }), onResult, ended)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    stop()
    expect(fetch.mock.calls[0]![1]!.signal!.aborted).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(onResult).not.toHaveBeenCalled()
    expect(ended).not.toHaveBeenCalled()
  })
})
