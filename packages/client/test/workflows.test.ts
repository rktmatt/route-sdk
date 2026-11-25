import type { ProjectedEvent } from "@route-sdk/core"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createRouteRuntime, type RouteEvent } from "../src/index.ts"
import { createTabs } from "../src/tabs.ts"
import { createWorkflowFold, openWorkflow } from "../src/workflows.ts"
import { fakeUi } from "./helpers.ts"

let seq = 0
const event = (type: ProjectedEvent["type"], extra: Partial<ProjectedEvent> = {}): ProjectedEvent => ({
  id: `e${++seq}`,
  workflowId: "wf_1",
  seq,
  at: "2026-11-25T00:00:00.000Z",
  actor: { kind: "user", id: "u1" },
  type,
  ...extra,
})

/** A workflow event stream the test writes to. */
function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) })
  const write = (name: string, data: unknown) =>
    controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`))
  return {
    response: new Response(body, { headers: { "content-type": "text/event-stream" } }),
    send: (e: ProjectedEvent) => write("event", e),
    ready: () => write("ready", { seq }),
    end: () => controller.close(),
  }
}

afterEach(() => {
  seq = 0
  document.body.innerHTML = ""
})

describe("createWorkflowFold", () => {
  it("follows a single handoff to its end", () => {
    const fold = createWorkflowFold("wf_1")
    fold.apply(event("action.requested", { actor: { kind: "agent" }, capability: "account.change-password" }))
    fold.apply(event("handoff.opened", { capability: "account.change-password", data: { reason: "user-owned" } }))
    expect(fold.state).toMatchObject({
      status: "waiting",
      waitingOn: [{ capability: "account.change-password", reason: "user-owned" }],
    })

    fold.apply(event("action.completed", { capability: "account.change-password", data: { output: { n: 3 } } }))
    fold.apply(event("handoff.completed", { capability: "account.change-password" }))
    expect(fold.state).toEqual({ workflowId: "wf_1", status: "completed", waitingOn: [], output: { n: 3 }, seq: 4 })
  })

  it("follows a defined workflow", () => {
    const fold = createWorkflowFold("wf_1")
    fold.apply(event("workflow.started", { capability: "account.recover" }))
    expect(fold.state.status).toBe("running")
    fold.apply(event("handoff.opened", { capability: "account.change-password" }))
    fold.apply(event("handoff.completed", { capability: "account.change-password" }))
    expect(fold.state.status).toBe("running")
    fold.apply(event("workflow.failed", { data: { error: { code: "refused", message: "No." } } }))
    expect(fold.state).toMatchObject({ status: "failed", error: { code: "refused", message: "No." } })
  })
})

describe("openWorkflow", () => {
  it("resolves with the past state at ready, then yields each new event", async () => {
    const server = stream()
    const opening = openWorkflow("wf_1", async () => server.response)
    server.send(event("workflow.started", { capability: "account.recover" }))
    server.send(event("handoff.opened", { capability: "account.change-password" }))
    server.ready()
    const handle = await opening
    expect(handle.state).toMatchObject({ status: "waiting", seq: 2 })

    const changed = handle.changed()
    server.send(event("handoff.completed", { capability: "account.change-password" }))
    expect(await changed).toMatchObject({ status: "running", seq: 3 })

    const iterator = handle[Symbol.asyncIterator]()
    server.send(event("workflow.completed", { data: { output: { done: true } } }))
    // Every event since ready, in order, including the one `changed()` already saw.
    expect((await iterator.next()).value).toMatchObject({ type: "handoff.completed" })
    expect((await iterator.next()).value).toMatchObject({ type: "workflow.completed" })
    expect(handle.state).toMatchObject({ status: "completed", output: { done: true } })

    server.end()
    expect(await iterator.next()).toEqual({ value: undefined, done: true })
    expect(handle.closed).toBe(true)
  })

  it("rejects when the workflow can't be read", async () => {
    const refusal = Response.json(
      { status: "error", error: { code: "unknown_workflow", message: "No such workflow." } },
      { status: 404 },
    )
    await expect(openWorkflow("wf_x", async () => refusal)).rejects.toThrow("No such workflow.")
  })

  it("aborts the request on close", async () => {
    const server = stream()
    let signal: AbortSignal | undefined
    const opening = openWorkflow("wf_1", async (s) => ((signal = s), server.response))
    server.ready()
    const handle = await opening
    handle.close()
    expect(signal?.aborted).toBe(true)
    expect(handle.closed).toBe(true)
  })
})

describe("the runtime follows workflows", () => {
  function setup() {
    // One stream per request: the runtime's own follow, then any resume() handle.
    const servers: ReturnType<typeof stream>[] = [stream()]
    const server = servers[0]!
    let opened = 0
    const answers: unknown[] = []
    const fetch = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => {
      if (String(url).startsWith("/_route/workflows/")) {
        if (opened++ === 0) return server.response
        const next = stream()
        servers.push(next)
        return next.response
      }
      if (String(url) === "/.well-known/agent-capabilities.json") {
        return Response.json({
          manifest: "route-sdk/2",
          capabilities: [
            {
              id: "account.change-password",
              secretFields: [],
              surfaces: [{ id: "password-form", kind: "page", href: "/s" }],
            },
          ],
        })
      }
      const answer = answers.shift()
      return Response.json(answer, { status: (answer as { status: string }).status === "handoff" ? 202 : 200 })
    })
    const navigate = vi.fn(() => {
      const root = document.createElement("section")
      root.dataset.surface = "password-form"
      document.body.append(root)
    })
    const runtime = createRouteRuntime({ fetch, navigate, ui: fakeUi(() => []) })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((e) => events.push(e))
    return { server, servers, answers, fetch, navigate, runtime, events }
  }

  const handoff = {
    status: "handoff",
    reason: "user-owned",
    capability: "account.change-password",
    surfaces: [],
    workflowId: "wf_1",
  }

  it("reports the person's call from the stream, once, with the agent's view", async () => {
    const { server, answers, fetch, runtime, events } = setup()
    answers.push(handoff)
    await runtime.agent.act({ capability: "account.change-password", open: false })
    server.send(event("action.requested", { actor: { kind: "agent" }, capability: "account.change-password" }))
    server.send(event("handoff.opened", { capability: "account.change-password" }))
    server.ready()
    await vi.waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => String(url).includes("/workflows/wf_1/"))).toBe(true),
    )
    expect(
      new Headers(fetch.mock.calls.find(([url]) => String(url).includes("/workflows/"))![1]!.headers).get(
        "route-actor",
      ),
    ).toBe("agent")

    answers.push({ status: "ok", output: { sessionsRevoked: 3, secretish: "x" } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await runtime.call("action", "account.change-password", {}, { actor: "user" })
    server.send(
      event("action.completed", { capability: "account.change-password", data: { output: { sessionsRevoked: 3 } } }),
    )
    server.send(event("handoff.completed", { capability: "account.change-password" }))

    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: "handoff.completed" }))
    const completed = events.filter((e) => e.type === "action.completed")
    expect(completed).toEqual([
      {
        type: "action.completed",
        capability: "account.change-password",
        actor: "user",
        output: { sessionsRevoked: 3 },
        workflowId: "wf_1",
      },
    ])
    expect(events.at(-1)).toEqual({
      type: "handoff.completed",
      capability: "account.change-password",
      workflowId: "wf_1",
    })
  })

  it("opens a handoff it didn't ask for, in the focused tab", async () => {
    const { server, answers, navigate, runtime, events } = setup()
    answers.push(handoff)
    await runtime.agent.act({ capability: "account.change-password", open: false })
    server.ready()
    await new Promise((resolve) => setTimeout(resolve, 0))

    // The workflow resumed elsewhere and handed off its next step.
    server.send(event("handoff.opened", { capability: "account.change-password", data: { reason: "confirm" } }))

    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith("/s"))
    expect(events).toContainEqual({
      type: "handoff.requested",
      capability: "account.change-password",
      reason: "confirm",
      workflowId: "wf_1",
    })
  })

  it("resumes a workflow as the agent, from another device", async () => {
    const { servers, fetch, runtime, events } = setup()
    const resuming = runtime.agent.resume({ workflowId: "wf_1" })
    await vi.waitFor(() => expect(servers).toHaveLength(2))
    for (const server of servers) {
      server.send(event("workflow.started", { capability: "account.recover" }))
      server.ready()
    }

    const handle = await resuming
    expect(handle.state.status).toBe("running")
    expect(events.at(-1)).toMatchObject({ type: "agent.called", method: "resume", target: "wf_1", outcome: "running" })
    expect(fetch.mock.calls.filter(([url]) => String(url) === "/_route/workflows/wf_1/events")).toHaveLength(2)
    handle.close()
  })
})

describe("the runtime and other tabs", () => {
  it("follows a workflow another tab learned about, without making a call itself", async () => {
    const quiet = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) =>
      String(url).startsWith("/_route/workflows/") ? stream().response : new Response(null, { status: 404 }),
    )
    createRouteRuntime({ fetch: quiet, ui: fakeUi(() => []) })

    createTabs().follow("wf_shared")

    await vi.waitFor(() =>
      expect(quiet.mock.calls.map(([url]) => String(url))).toContain("/_route/workflows/wf_shared/events"),
    )
  })
})

describe("createTabs", () => {
  function env(focused: boolean) {
    const win = new EventTarget()
    const doc = Object.assign(new EventTarget(), { hasFocus: () => focused, visibilityState: "visible" as const })
    return { window: win as unknown as Window, document: doc as unknown as Document }
  }

  it("gives focus to the tab that had it last", async () => {
    const a = env(true)
    const b = env(false)
    const tabA = createTabs("test-focus", { Channel: BroadcastChannel, ...a })
    const tabB = createTabs("test-focus", { Channel: BroadcastChannel, ...b })
    await vi.waitFor(() => expect(tabB.hasFocus()).toBe(false))
    expect(tabA.hasFocus()).toBe(true)

    b.window.dispatchEvent(new Event("focus"))
    await vi.waitFor(() => expect(tabA.hasFocus()).toBe(false))
    expect(tabB.hasFocus()).toBe(true)
  })

  it("shares the workflows to follow", async () => {
    const tabA = createTabs("test-follow", { Channel: BroadcastChannel, ...env(true) })
    const tabB = createTabs("test-follow", { Channel: BroadcastChannel, ...env(false) })
    const followed: string[] = []
    tabB.onFollow((id) => followed.push(id))
    tabA.follow("wf_9")
    await vi.waitFor(() => expect(followed).toEqual(["wf_9"]))
  })

  it("acts alone without BroadcastChannel", () => {
    expect(createTabs("x", { Channel: undefined, ...env(false) }).hasFocus()).toBe(true)
  })
})
