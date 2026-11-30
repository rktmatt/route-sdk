import { defineAction, defineQuery, RouteError } from "@route-sdk/core"
import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createMemoryEventBus, createRouteHandler, sseStream, type EventBus } from "../src/index.ts"

const ORIGIN = "https://shop.test"

let profile = { name: "Ada" }
let session: "user" | "owner" | "none" = "user"

const readProfile = defineQuery({
  id: "account.profile",
  description: "Read the profile.",
  input: z.object({ field: z.string().optional() }),
  owner: "shared",
  live: true,
  invalidatedBy: ["account.update-profile"],
  permission: ({ principal }) => principal.authenticated,
  handler: ({ field }) => {
    if (field === "missing") throw new RouteError("not_found", "No such field.", 404)
    if (profile.name === "boom") throw new RouteError("unavailable", "Try again.", 503)
    return { ...profile }
  },
})

const updateProfile = defineAction({
  id: "account.update-profile",
  description: "Update the profile.",
  input: z.object({ name: z.string() }),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: ({ name }) => {
    profile = { name }
    return profile
  },
})

const other = defineAction({
  id: "cart.add-item",
  description: "Unrelated.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: () => null,
})

const notLive = defineQuery({
  id: "account.plan",
  description: "Not live.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: () => "pro",
})

const ownerOnly = defineQuery({
  id: "account.secrets",
  description: "Owner only.",
  input: z.object({}),
  owner: "user",
  live: true,
  permission: () => true,
  handler: () => [],
})

const stock = defineQuery({
  id: "shop.stock",
  description: "Stock, the same for everyone.",
  input: z.object({}),
  owner: "shared",
  live: true,
  invalidatedBy: [{ capability: "cart.add-item", scope: "all" }],
  permission: () => true,
  handler: () => ({ left: 3 }),
})

const bus = createMemoryEventBus()
let subscribers = 0
const events: EventBus = {
  publish: (event) => bus.publish(event),
  subscribe(listener) {
    subscribers++
    const stop = bus.subscribe(listener)
    return () => {
      subscribers--
      stop()
    }
  },
}
const handler = createRouteHandler({
  capabilities: [readProfile, updateProfile, other, notLive, ownerOnly, stock],
  context: () => ({
    principal: session === "none" ? { authenticated: false } : { authenticated: true, userId: "u1" },
    ctx: {},
  }),
  events,
})

const open: AbortController[] = []
afterEach(() => {
  for (const controller of open.splice(0)) controller.abort()
  profile = { name: "Ada" }
  session = "user"
})

function subscribe(capability: string, input?: unknown, headers: Record<string, string> = {}) {
  const controller = new AbortController()
  open.push(controller)
  return handler(
    new Request(`${ORIGIN}/_route/live/${capability}`, {
      method: "POST",
      headers: { "route-actor": "user", origin: ORIGIN, "content-type": "application/json", ...headers },
      body: JSON.stringify(input === undefined ? {} : { input }),
      signal: controller.signal,
    }),
  )
}

function act(name: string) {
  return handler(
    new Request(`${ORIGIN}/_route/act`, {
      method: "POST",
      headers: { "route-actor": "user", origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ capability: "account.update-profile", input: { name } }),
    }),
  )
}

/** Reads SSE events off a response body, one at a time. */
function reader(response: Response | undefined) {
  expect(response?.headers.get("content-type")).toContain("text/event-stream")
  const stream = response!.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  return async (): Promise<{ event: string; data: unknown } | "closed"> => {
    for (;;) {
      const boundary = buffer.indexOf("\n\n")
      if (boundary >= 0) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const lines = block.split("\n")
        const event = lines.find((line) => line.startsWith("event: "))?.slice(7)
        const data = lines.find((line) => line.startsWith("data: "))?.slice(6)
        if (event && data) return { event, data: JSON.parse(data) }
        continue // A comment: open or heartbeat.
      }
      const { value, done } = await stream.read()
      if (done) return "closed"
      buffer += value
    }
  }
}

describe("live queries", () => {
  it("sends the first result, then again after an action that invalidates it", async () => {
    const next = reader(await subscribe("account.profile"))
    expect(await next()).toEqual({ event: "result", data: { status: "ok", output: { name: "Ada" } } })

    await act("Grace")

    expect(await next()).toEqual({ event: "result", data: { status: "ok", output: { name: "Grace" } } })
  })

  it("ignores actions it doesn't list", async () => {
    const next = reader(await subscribe("account.profile"))
    await next()
    events.publish({ type: "action.completed", capability: "cart.add-item" })
    await act("Grace")

    // Had the unrelated event re-run the query, the next result would still say Ada.
    expect(await next()).toMatchObject({ data: { output: { name: "Grace" } } })
  })

  it("collapses invalidations that arrive during a run", async () => {
    const next = reader(await subscribe("account.profile"))
    await next()
    events.publish({ type: "action.completed", capability: "account.update-profile", userId: "u1" })
    events.publish({ type: "action.completed", capability: "account.update-profile", userId: "u1" })
    events.publish({ type: "action.completed", capability: "account.update-profile", userId: "u1" })
    await next()
    await next()
    const third = await Promise.race([next(), new Promise((resolve) => setTimeout(() => resolve("none"), 30))])
    expect(third).toBe("none")
  })

  it("checks permission again on each push, and closes on logout", async () => {
    const next = reader(await subscribe("account.profile"))
    await next()

    session = "none"
    events.publish({ type: "action.completed", capability: "account.update-profile", userId: "u1" })

    expect(await next()).toEqual({
      event: "error",
      data: { status: "error", error: { code: "forbidden", message: "Not allowed (permission)." } },
    })
    expect(await next()).toBe("closed")
  })

  it("keeps the stream open after a handler error", async () => {
    const next = reader(await subscribe("account.profile"))
    await next()

    await act("boom")
    expect(await next()).toEqual({
      event: "error",
      data: { status: "error", error: { code: "unavailable", message: "Try again." } },
    })

    await act("Grace")
    expect(await next()).toMatchObject({ event: "result", data: { output: { name: "Grace" } } })
  })

  it("refuses at open with a JSON response", async () => {
    session = "none"
    const forbidden = await subscribe("account.profile")
    expect(forbidden!.status).toBe(403)
    expect(await forbidden!.json()).toMatchObject({ status: "error", error: { code: "forbidden" } })

    session = "user"
    const handoff = await subscribe("account.secrets", undefined, { "route-actor": "agent" })
    expect(handoff!.status).toBe(202)

    expect((await subscribe("account.plan"))!.status).toBe(400)
    expect((await subscribe("account.nothing"))!.status).toBe(404)
    expect((await subscribe("account.profile", { field: 1 }))!.status).toBe(422)
    expect((await subscribe("account.profile", { field: "missing" }))!.status).toBe(404)
  })

  it("needs an actor and a same-origin request", async () => {
    expect((await subscribe("account.profile", undefined, { origin: "https://evil.test" }))!.status).toBe(403)
    const request = new Request(`${ORIGIN}/_route/live/account.profile`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: "{}",
    })
    expect((await handler(request))!.status).toBe(400)
  })

  it("takes its input in the body, with POST or QUERY, never in the URL", async () => {
    const get = new Request(`${ORIGIN}/_route/live/account.profile?input=%7B%7D`, {
      headers: { "route-actor": "user", origin: ORIGIN },
    })
    expect((await handler(get))!.status).toBe(405)
    const malformed = new Request(`${ORIGIN}/_route/live/account.profile`, {
      method: "POST",
      headers: { "route-actor": "user", origin: ORIGIN, "content-type": "application/json" },
      body: "{nope",
    })
    expect(await (await handler(malformed))!.json()).toMatchObject({ error: { code: "invalid_json" } })
    const controller = new AbortController()
    open.push(controller)
    const query = await handler(
      new Request(`${ORIGIN}/_route/live/account.profile`, {
        method: "QUERY",
        headers: { "route-actor": "user", origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ input: { field: "name" } }),
        signal: controller.signal,
      }),
    )
    expect(await reader(query)()).toMatchObject({ event: "result" })
  })

  it("re-runs for the same user's actions, or anyone's with scope all", async () => {
    const mine = reader(await subscribe("account.profile"))
    const shared = reader(await subscribe("shop.stock"))
    await mine()
    await shared()
    const quiet = (next: () => Promise<unknown>) =>
      Promise.race([next(), new Promise((resolve) => setTimeout(() => resolve("none"), 30))])

    events.publish({ type: "action.completed", capability: "account.update-profile", userId: "u2" })
    expect(await quiet(mine)).toBe("none")

    events.publish({ type: "action.completed", capability: "cart.add-item", userId: "u2" })
    expect(await shared()).toMatchObject({ event: "result" })
  })

  it("unsubscribes when the client goes away", async () => {
    const next = reader(await subscribe("account.profile"))
    await next()
    expect(subscribers).toBe(1)

    open.pop()!.abort()
    await vi.waitFor(() => expect(subscribers).toBe(0))
  })
})

describe("sseStream", () => {
  it("runs cleanup once when the client cancels", async () => {
    const cleanup = vi.fn()
    const stream = sseStream((sink) => {
      sink.send("hello", { a: 1 })
      return cleanup
    }).body!.getReader()
    await stream.read()
    await stream.cancel()
    await stream.cancel()
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it("runs cleanup once when the server closes", async () => {
    const cleanup = vi.fn()
    const next = reader(
      sseStream((sink) => {
        setTimeout(() => {
          sink.close()
          sink.close()
        }, 0)
        return cleanup
      }),
    )
    expect(await next()).toBe("closed")
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it("sends heartbeats", async () => {
    vi.useFakeTimers()
    const response = sseStream(() => {}, { heartbeatMs: 1000 })
    const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    expect((await stream.read()).value).toBe(": open\n\n")
    await vi.advanceTimersByTimeAsync(1000)
    expect((await stream.read()).value).toBe(": ping\n\n")
    await stream.cancel()
    vi.useRealTimers()
  })
})
