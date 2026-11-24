import type { AgentComponent } from "@ui-sdk/core/agent"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createRouteRuntime, type RouteEvent, type UiAgent } from "../src/index.ts"

const surfaces = [{ id: "password-form", kind: "page" as const, href: "/settings/security" }]
const manifest = {
  manifest: "route-sdk/1",
  capabilities: [{ id: "account.change-password", kind: "action", surfaces }],
}

function fakeUi(components: () => AgentComponent[]): UiAgent {
  return {
    snapshot: components,
    act: vi.fn(async () => ({ ok: true, steps: [], appeared: [], values: {} })),
    query: vi.fn(async () => []),
    subscribe: vi.fn(() => () => {}),
  }
}

function fakeFetch(routes: Record<string, (init?: RequestInit) => unknown>) {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const handler = routes[String(url)]
    if (!handler) return new Response("not found", { status: 404 })
    const body = handler(init)
    return Response.json(body, { status: (body as { status?: string }).status === "handoff" ? 202 : 200 })
  })
}

afterEach(() => {
  document.body.innerHTML = ""
})

describe("agent.act on a capability", () => {
  it("calls the server as the agent", async () => {
    const fetch = fakeFetch({ "/_route/act": () => ({ status: "ok", output: { added: true } }) })
    const { agent } = createRouteRuntime({ fetch, ui: fakeUi(() => []) })

    const result = await agent.act({ capability: "cart.add-item", input: { sku: "a" }, idempotencyKey: "k" })

    expect(result).toEqual({ status: "ok", output: { added: true } })
    const init = fetch.mock.calls[0]![1]!
    expect(new Headers(init.headers).get("route-actor")).toBe("agent")
    expect(JSON.parse(String(init.body))).toEqual({ capability: "cart.add-item", input: { sku: "a" }, idempotencyKey: "k" })
  })

  it("opens the surface on handoff and returns the components it brought", async () => {
    const before: AgentComponent = { ref: "c1", component: "button", label: "Home", actions: ["press"] }
    const field: AgentComponent = { ref: "c2", component: "password-input", label: "New password", actions: ["setValue"] }
    let page = [before]
    const navigate = vi.fn(() => {
      page = [{ ...before, offPage: true }, field]
      setTimeout(() => {
        const root = document.createElement("section")
        root.dataset.surface = "password-form"
        document.body.append(root)
      }, 10)
    })
    const fetch = fakeFetch({
      "/_route/act": () => ({ status: "handoff", reason: "user-owned", capability: "account.change-password", surfaces }),
    })
    const runtime = createRouteRuntime({ fetch, navigate, ui: fakeUi(() => page) })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((e) => events.push(e))

    const result = await runtime.agent.act({ capability: "account.change-password" })

    expect(navigate).toHaveBeenCalledWith("/settings/security")
    expect(result.status).toBe("handoff")
    expect(result.opened?.components).toEqual([field])
    expect(events).toEqual([{ type: "handoff.opened", capability: "account.change-password", surface: "password-form" }])
  })

  it("prefers a registered modal opener over navigation", async () => {
    const modal = [{ id: "password-form", kind: "modal" as const }, ...surfaces]
    const fetch = fakeFetch({ "/.well-known/agent-capabilities.json": () => ({ ...manifest, capabilities: [{ id: "account.change-password", surfaces: modal }] }) })
    const navigate = vi.fn()
    const runtime = createRouteRuntime({ fetch, navigate, ui: fakeUi(() => []) })
    runtime.registerSurface("password-form", {
      modal: () => {
        const root = document.createElement("div")
        root.dataset.surface = "password-form"
        document.body.append(root)
      },
    })

    const opened = await runtime.agent.open("account.change-password")

    expect(opened.surface.kind).toBe("modal")
    expect(navigate).not.toHaveBeenCalled()
  })

  it("fails clearly when a surface never mounts", async () => {
    const fetch = fakeFetch({ "/.well-known/agent-capabilities.json": () => manifest })
    const { agent } = createRouteRuntime({ fetch, navigate: () => {}, ui: fakeUi(() => []), openTimeoutMs: 20 })
    await expect(agent.open("account.change-password")).rejects.toThrow(/data-surface="password-form"/)
  })
})

describe("events", () => {
  it("tells the agent a user's action completed, without its input", async () => {
    const fetch = fakeFetch({ "/_route/act": () => ({ status: "ok", output: { sessionsRevoked: 2 } }) })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((e) => events.push(e))

    await runtime.call("action", "account.change-password", { current: "old", next: "secret-value" }, { actor: "user" })

    expect(events).toEqual([
      { type: "action.completed", capability: "account.change-password", actor: "user", output: { sessionsRevoked: 2 } },
    ])
    expect(JSON.stringify(events)).not.toContain("secret-value")
  })
})

describe("the agent bridge", () => {
  it("routes UI steps and text queries to UI SDK", async () => {
    const ui = fakeUi(() => [])
    const { agent } = createRouteRuntime({ fetch: fakeFetch({}), ui })
    await agent.act({ steps: [{ ref: "Save", action: "press" }] })
    await agent.query({ text: "password" })
    expect(ui.act).toHaveBeenCalledWith({ steps: [{ ref: "Save", action: "press" }] })
    expect(ui.query).toHaveBeenCalledWith({ text: "password" })
  })

  it("discovers capabilities as the agent", async () => {
    const fetch = fakeFetch({ "/_route/capabilities?q=pass%20word": () => ({ capabilities: [{ id: "x" }] }) })
    const { agent } = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    expect(await agent.discover("pass word")).toEqual([{ id: "x" }])
    expect(new Headers(fetch.mock.calls[0]![1]!.headers).get("route-actor")).toBe("agent")
  })

  it("does not expose a way to act as the user", () => {
    const { agent } = createRouteRuntime({ fetch: fakeFetch({}), ui: fakeUi(() => []), exposeOnWindow: true })
    expect((window as unknown as { routeSdk: unknown }).routeSdk).toBe(agent)
    expect(Object.keys(agent)).not.toContain("call")
  })

  it("does not create the UI SDK bridge until it is used", () => {
    expect(() => createRouteRuntime({ fetch: fakeFetch({}) })).not.toThrow()
  })
})
