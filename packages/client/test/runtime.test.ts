import type { AgentComponent } from "@ui-sdk/core/agent"
import { afterEach, describe, expect, it, vi } from "vitest"
import { actorFromSource, createRouteRuntime, type RouteEvent } from "../src/index.ts"
import { fakeFetch, fakeUi } from "./helpers.ts"

const surfaces = [{ id: "password-form", kind: "page" as const, href: "/settings/security" }]
const manifest = {
  manifest: "route-sdk/2",
  capabilities: [{ id: "account.change-password", kind: "action", surfaces }],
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
    const init = fetch.mock.calls.find(([url]) => url === "/_route/act")![1]!
    expect(new Headers(init.headers).get("route-actor")).toBe("agent")
    expect(JSON.parse(String(init.body))).toEqual({
      capability: "cart.add-item",
      input: { sku: "a" },
      idempotencyKey: "k",
    })
  })

  it("opens the surface on handoff and returns the components it brought", async () => {
    const before: AgentComponent = { ref: "c1", component: "button", label: "Home", actions: ["press"] }
    const field: AgentComponent = {
      ref: "c2",
      component: "password-input",
      label: "New password",
      actions: ["setValue"],
    }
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
      "/_route/act": () => ({
        status: "handoff",
        reason: "user-owned",
        capability: "account.change-password",
        surfaces,
      }),
    })
    const runtime = createRouteRuntime({ fetch, navigate, ui: fakeUi(() => page) })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((e) => events.push(e))

    const result = await runtime.agent.act({ capability: "account.change-password" })

    expect(navigate).toHaveBeenCalledWith("/settings/security")
    expect(result.status).toBe("handoff")
    expect(result.opened?.components).toEqual([field])
    expect(events).toEqual([
      { type: "handoff.requested", capability: "account.change-password", reason: "user-owned" },
      { type: "handoff.opened", capability: "account.change-password", surface: "password-form" },
      expect.objectContaining({
        type: "agent.called",
        method: "act",
        target: "account.change-password",
        outcome: "handoff",
      }),
    ])
  })

  it("prefers a registered modal opener over navigation", async () => {
    const modal = [{ id: "password-form", kind: "modal" as const }, ...surfaces]
    const fetch = fakeFetch({
      "/.well-known/agent-capabilities.json": () => ({
        ...manifest,
        capabilities: [{ id: "account.change-password", surfaces: modal }],
      }),
    })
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

  it("passes the abort signal to fetch", async () => {
    const fetch = fakeFetch({ "/_route/act": () => ({ status: "ok", output: null }) })
    const { agent } = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const signal = new AbortController().signal

    await agent.act({ capability: "cart.add-item", signal })

    expect(fetch.mock.calls.find(([url]) => url === "/_route/act")![1]!.signal).toBe(signal)
  })

  it("reports an aborted call as aborted", async () => {
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError")
      return Response.json({ status: "ok", output: null })
    })
    const { agent } = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const controller = new AbortController()
    controller.abort()

    const result = await agent.query({ capability: "account.profile", signal: controller.signal })

    expect(result.status === "error" && result.error.code).toBe("aborted")
  })

  it("returns a deferred handoff before opening its surface", async () => {
    const navigate = vi.fn(() => {
      const root = document.createElement("section")
      root.dataset.surface = "password-form"
      document.body.append(root)
    })
    const fetch = fakeFetch({
      "/_route/act": () => ({
        status: "handoff",
        reason: "user-owned",
        capability: "account.change-password",
        surfaces,
      }),
    })
    const { agent } = createRouteRuntime({ fetch, navigate, ui: fakeUi(() => []) })

    const result = await agent.act({ capability: "account.change-password", open: "deferred" })

    expect(result.status).toBe("handoff")
    expect(result.opened).toBeUndefined()
    expect(navigate).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(navigate).toHaveBeenCalledWith("/settings/security")
  })

  describe("modal surfaces", () => {
    const modal = [...surfaces, { id: "password-form", kind: "modal" as const }]
    const withModal = () =>
      fakeFetch({
        "/.well-known/agent-capabilities.json": () => ({
          ...manifest,
          capabilities: [{ id: "account.change-password", surfaces: modal }],
        }),
      })
    const mountSurface = (delay: number) =>
      setTimeout(() => {
        const root = document.createElement("div")
        root.dataset.surface = "password-form"
        document.body.append(root)
      }, delay)

    it("waits for an opener that resolves once mounted", async () => {
      const runtime = createRouteRuntime({ fetch: withModal(), navigate: vi.fn(), ui: fakeUi(() => []) })
      runtime.registerSurface("password-form", {
        modal: () => new Promise<void>((resolve) => setTimeout(() => (mountSurface(0), resolve()), 5)),
      })

      const opened = await runtime.agent.open("account.change-password")

      expect(opened.surface.kind).toBe("modal")
      expect(document.querySelector('[data-surface="password-form"]')).not.toBeNull()
    })

    it("does not wait for an opener whose promise settles on close", async () => {
      const runtime = createRouteRuntime({ fetch: withModal(), ui: fakeUi(() => []) })
      runtime.registerSurface("password-form", {
        modal: () => {
          mountSurface(5)
          return new Promise(() => {}) // Like Nuxt UI's overlay.open(): settles when the modal closes.
        },
      })

      await expect(runtime.agent.open("account.change-password")).resolves.toMatchObject({
        surface: { kind: "modal" },
      })
    })

    it("fails when the opener fails", async () => {
      const runtime = createRouteRuntime({ fetch: withModal(), ui: fakeUi(() => []) })
      runtime.registerSurface("password-form", { modal: () => Promise.reject(new Error("no overlay")) })
      await expect(runtime.agent.open("account.change-password")).rejects.toThrow("no overlay")
    })

    it("falls back to href when no opener is registered", async () => {
      const navigate = vi.fn(() => mountSurface(0))
      const runtime = createRouteRuntime({ fetch: withModal(), navigate, ui: fakeUi(() => []) })

      const opened = await runtime.agent.open("account.change-password")

      expect(navigate).toHaveBeenCalledWith("/settings/security")
      expect(opened.surface.kind).toBe("page")
    })

    it("returns only the components the modal brought, not the page behind it", async () => {
      const behind: AgentComponent = { ref: "c1", component: "input", label: "Display name", actions: ["setValue"] }
      const inModal: AgentComponent = {
        ref: "c2",
        component: "password-input",
        label: "New password",
        actions: ["setValue"],
      }
      let page = [behind]
      const runtime = createRouteRuntime({ fetch: withModal(), ui: fakeUi(() => page) })
      runtime.registerSurface("password-form", {
        modal: () => {
          page = [behind, inModal]
          mountSurface(0)
        },
      })

      const opened = await runtime.agent.open("account.change-password")

      expect(opened.components).toEqual([inModal])
    })

    it("returns a reopened modal's components, which keep their refs", async () => {
      const inModal: AgentComponent = { ref: "c2", component: "input", label: "New password", actions: ["setValue"] }
      let page: AgentComponent[] = [{ ...inModal, offPage: true }]
      const runtime = createRouteRuntime({ fetch: withModal(), ui: fakeUi(() => page) })
      runtime.registerSurface("password-form", {
        modal: () => {
          page = [inModal]
          mountSurface(0)
        },
      })

      const opened = await runtime.agent.open("account.change-password")

      expect(opened.components).toEqual([inModal])
    })
  })

  it("fails clearly when a surface never mounts", async () => {
    const fetch = fakeFetch({ "/.well-known/agent-capabilities.json": () => manifest })
    const { agent } = createRouteRuntime({ fetch, navigate: () => {}, ui: fakeUi(() => []), openTimeoutMs: 20 })
    await expect(agent.open("account.change-password")).rejects.toThrow(/data-surface="password-form"/)
  })
})

describe("under a path prefix", () => {
  it("reads the manifest and calls the server at the paths it is given", async () => {
    const fetch = fakeFetch({
      "/app/.well-known/agent-capabilities.json": () => manifest,
      "/app/_route/query": () => ({ status: "ok", output: { name: "Ada" } }),
    })
    const runtime = createRouteRuntime({
      fetch,
      ui: fakeUi(() => []),
      basePath: "/app/_route",
      manifestPath: "/app/.well-known/agent-capabilities.json",
    })
    expect((await runtime.agent.manifest()).manifest).toBe("route-sdk/2")
    expect(await runtime.call("query", "account.profile", {}, { actor: "user" })).toMatchObject({ status: "ok" })
  })
})

describe("handoff workflows", () => {
  it("sends the handoff's workflow back with the person's call, once", async () => {
    let answer: unknown = {
      status: "handoff",
      reason: "user-owned",
      capability: "account.change-password",
      surfaces: [],
      workflowId: "wf_1",
    }
    const fetch = fakeFetch({ "/_route/act": () => answer })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((e) => events.push(e))

    await runtime.agent.act({ capability: "account.change-password", open: false })
    expect(events[0]).toMatchObject({ type: "handoff.requested", workflowId: "wf_1" })

    answer = { status: "ok", output: { sessionsRevoked: 3 } }
    await runtime.call("action", "account.change-password", { next: "x" }, { actor: "user" })
    await runtime.call("action", "account.change-password", { next: "x" }, { actor: "user" })

    const bodies = fetch.mock.calls
      .filter(([url]) => url === "/_route/act")
      .map(([, init]) => JSON.parse(String(init!.body)))
    expect(bodies.map((b) => b.workflowId)).toEqual([undefined, "wf_1", undefined])
  })

  it("opens the surface of the step a workflow handed off", async () => {
    const navigate = vi.fn(() => {
      const root = document.createElement("section")
      root.dataset.surface = "password-form"
      document.body.append(root)
    })
    const fetch = fakeFetch({
      "/_route/act": () => ({
        status: "handoff",
        reason: "user-owned",
        capability: "account.change-password",
        surfaces,
        workflowId: "wf_2",
      }),
    })
    const runtime = createRouteRuntime({ fetch, navigate, ui: fakeUi(() => []) })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((e) => events.push(e))

    const result = await runtime.agent.act({ capability: "account.secure", input: { alerts: true } })

    expect(result.opened?.capability).toBe("account.change-password")
    expect(events).toContainEqual({
      type: "handoff.opened",
      capability: "account.change-password",
      surface: "password-form",
    })
    expect(runtime.takeDraft("account.change-password")).toBeUndefined()
  })
})

describe("handoff drafts", () => {
  const handoff = () => ({
    status: "handoff",
    reason: "confirm",
    capability: "account.update-notifications",
    surfaces: [],
  })

  it("keeps the agent's input, minus secret fields, for the surface to pre-fill once", async () => {
    const fetch = fakeFetch({
      "/_route/act": handoff,
      "/.well-known/agent-capabilities.json": () => ({
        manifest: "route-sdk/2",
        capabilities: [{ id: "account.update-notifications", secretFields: ["pin"], surfaces: [] }],
      }),
    })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const arrived: string[] = []
    runtime.onDraft((id) => arrived.push(id))

    await runtime.agent.act({
      capability: "account.update-notifications",
      input: { digest: "daily", pin: "1234" },
      open: false,
    })

    expect(arrived).toEqual(["account.update-notifications"])
    expect(runtime.takeDraft("account.update-notifications")).toEqual({ digest: "daily" })
    expect(runtime.takeDraft("account.update-notifications")).toBeUndefined()
  })

  it("keeps nothing for a capability the public manifest doesn't list", async () => {
    const fetch = fakeFetch({
      "/_route/act": handoff,
      "/.well-known/agent-capabilities.json": () => ({ manifest: "route-sdk/2", capabilities: [] }),
    })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })

    await runtime.agent.act({
      capability: "account.update-notifications",
      input: { digest: "daily", pin: "1234" },
      open: false,
    })

    expect(runtime.takeDraft("account.update-notifications")).toBeUndefined()
  })

  it("keeps nothing when it can't read which fields are secret", async () => {
    const fetch = fakeFetch({ "/_route/act": handoff })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })

    await runtime.agent.act({ capability: "account.update-notifications", input: { digest: "daily" }, open: false })

    expect(runtime.takeDraft("account.update-notifications")).toBeUndefined()
  })
})

describe("actor of a call without a source", () => {
  const actorsSent = (fetch: ReturnType<typeof fakeFetch>) =>
    fetch.mock.calls
      .filter(([url]) => String(url) === "/_route/act")
      .map(([, init]) => new Headers(init?.headers).get("route-actor"))

  it("is the agent's while the agent's steps run, and the user's otherwise", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const fetch = fakeFetch({ "/_route/act": () => ({ status: "ok", output: null }) })
    const ui = fakeUi(() => [])
    const runtime = createRouteRuntime({ fetch, ui })
    // The app's button handler, pressed by the agent, forgets to pass the press's source.
    vi.mocked(ui.act).mockImplementation(async () => {
      await runtime.call("action", "account.delete", {})
      return { ok: true, steps: [], appeared: [], values: {} }
    })

    await runtime.agent.act({ steps: [{ ref: "e1", action: "press" }] })
    await runtime.call("action", "account.delete", {})

    expect(actorsSent(fetch)).toEqual(["agent", "user"])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain("account.delete")
    warn.mockRestore()
  })

  it("is the agent's inside an agent scope, without a warning, until it is released", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const fetch = fakeFetch({ "/_route/act": () => ({ status: "ok", output: null }) })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })

    // An agent tool's own code, such as a Nuxt WebMCP tool, calls the capability as the app would.
    const release = runtime.agentScope()
    await runtime.call("action", "account.delete", {})
    release()
    release()
    await runtime.call("action", "account.delete", {})

    expect(actorsSent(fetch)).toEqual(["agent", "user"])
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it("follows the source when one is given", () => {
    expect(actorFromSource("agent")).toBe("agent")
    expect(actorFromSource("mouse")).toBe("user")
    expect(actorFromSource("programmatic")).toBeUndefined()
    expect(actorFromSource(undefined)).toBeUndefined()
  })
})

describe("events", () => {
  it("tells the agent a user's action completed, without its input", async () => {
    const fetch = fakeFetch({
      "/.well-known/agent-capabilities.json": () => ({
        manifest: "route-sdk/2",
        capabilities: [{ id: "account.change-password", kind: "action", owner: "shared", output: { agent: "full" } }],
      }),
      "/_route/act": () => ({ status: "ok", output: { sessionsRevoked: 2 } }),
    })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((e) => events.push(e))

    await runtime.call("action", "account.change-password", { current: "old", next: "secret-value" }, { actor: "user" })

    expect(events).toEqual([
      {
        type: "action.completed",
        capability: "account.change-password",
        actor: "user",
        output: { sessionsRevoked: 2 },
      },
    ])
    expect(JSON.stringify(events)).not.toContain("secret-value")
  })
})

describe("events of the person's calls", () => {
  const withManifest = (output: object, owner = "user") =>
    fakeFetch({
      "/.well-known/agent-capabilities.json": () => ({
        manifest: "route-sdk/2",
        capabilities: [{ id: "keys.create", kind: "action", owner, output }],
      }),
      "/_route/act": () => ({ status: "ok", output: { key: "sk_live_abc", id: "k1" } }),
    })
  const completed = async (fetch: ReturnType<typeof fakeFetch>, capability = "keys.create") => {
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((event) => events.push(event))
    await runtime.call("action", capability, {}, { actor: "user" })
    return events.find((event) => event.type === "action.completed")
  }

  it("carry only what the agent could read in history", async () => {
    expect(await completed(withManifest({ agent: "status" }))).toMatchObject({ output: undefined })
    expect(await completed(withManifest({ agent: "full", secret: ["key"] }))).toMatchObject({ output: { id: "k1" } })
    expect(await completed(withManifest({ agent: "summary", secret: ["key"] }))).toMatchObject({
      output: { type: "object", keys: ["id"] },
    })
    expect(await completed(withManifest({ agent: "full", secret: true }))).toMatchObject({ output: undefined })
  })

  it("carry no output for a capability the manifest doesn't list", async () => {
    expect(await completed(withManifest({ agent: "full" }), "keys.hidden")).toMatchObject({ output: undefined })
  })

  it("survive a listener that throws", async () => {
    const fetch = fakeFetch({ "/_route/act": () => ({ status: "ok", output: {} }) })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    runtime.agent.onEvent(() => {
      throw new Error("agent code")
    })
    await expect(runtime.call("action", "cart.add", {}, { actor: "user" })).resolves.toEqual({
      status: "ok",
      output: {},
    })
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })

  it("stop taking tickets up front once the server says grants are off", async () => {
    const routes = withManifest({ agent: "status" })
    // The server's answer with grants off.
    const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
      String(url) === "/_route/tickets"
        ? Response.json({ status: "error", error: { code: "not_found", message: "Grants are off." } }, { status: 404 })
        : routes(url, init),
    )
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    await runtime.call("action", "keys.create", {}, { actor: "user" })
    await runtime.call("action", "keys.create", {}, { actor: "user" })
    const tickets = fetch.mock.calls.filter(([url]) => String(url) === "/_route/tickets")
    expect(tickets).toHaveLength(1)
  })
})

describe("handoff surfaces", () => {
  const modal = [{ id: "pw-modal", kind: "modal" as const }]
  function setup(userCall: () => unknown = () => ({ status: "ok", output: {} })) {
    const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = String(url)
      if (path.endsWith("agent-capabilities.json")) {
        return Response.json({
          manifest: "route-sdk/2",
          capabilities: [{ id: "account.rename", kind: "action", owner: "shared", secretFields: [], surfaces: modal }],
        })
      }
      if (new Headers(init?.headers).get("route-actor") === "agent") {
        return Response.json(
          { status: "handoff", reason: "confirm", capability: "account.rename", surfaces: modal },
          { status: 202 },
        )
      }
      return Response.json(await userCall())
    })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    runtime.registerSurface("pw-modal", {
      modal: () => {
        const root = document.createElement("div")
        root.dataset.surface = "pw-modal"
        document.body.append(root)
      },
    })
    const events: RouteEvent[] = []
    runtime.agent.onEvent((event) => events.push(event))
    const close = () => document.querySelector('[data-surface="pw-modal"]')?.remove()
    return { runtime, events, close }
  }
  const dismissed = (events: RouteEvent[]) => events.filter((event) => event.type === "handoff.dismissed")

  it("tells the agent when the person closes a handoff's surface, and drops its draft", async () => {
    const { runtime, events, close } = setup()
    await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
    close()
    await vi.waitFor(() =>
      expect(dismissed(events)).toEqual([
        { type: "handoff.dismissed", capability: "account.rename", surface: "pw-modal" },
      ]),
    )
    expect(runtime.takeDraft("account.rename")).toBeUndefined()
  })

  it("says nothing when the surface closes because the person's call succeeded", async () => {
    const { runtime, events, close } = setup()
    await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
    await runtime.call("action", "account.rename", { name: "Ada" }, { actor: "user" })
    close()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(dismissed(events)).toEqual([])
  })

  it("waits for the person's call in flight before deciding", async () => {
    let answer: (value: unknown) => void = () => {}
    const { runtime, events, close } = setup(() => new Promise((resolve) => (answer = resolve)))
    await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
    const submitted = runtime.call("action", "account.rename", { name: "Ada" }, { actor: "user" })
    await vi.waitFor(() => expect(answer).not.toBeUndefined())
    close() // the app closes the modal before the response
    await new Promise((resolve) => setTimeout(resolve, 10))
    answer({ status: "ok", output: {} })
    await submitted
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(dismissed(events)).toEqual([])
  })

  it("can't open a surface with neither an opener nor an href", async () => {
    const { runtime } = setup()
    await expect(runtime.agent.open("nothing.here")).rejects.toThrow(/has no surface/)
    const fetch = fakeFetch({
      "/.well-known/agent-capabilities.json": () => ({
        manifest: "route-sdk/2",
        capabilities: [{ id: "account.rename", kind: "action", surfaces: [{ id: "x", kind: "modal" }] }],
      }),
    })
    const bare = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    await expect(bare.agent.open("account.rename")).rejects.toThrow(/register an opener or give it an href/)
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

  it("reports steps whose change the page canceled", async () => {
    const ui = fakeUi(() => [])
    vi.mocked(ui.act).mockResolvedValue({
      ok: true,
      steps: [
        { step: 0, ref: "c6", result: false },
        { step: 1, ref: "c7", changes: [{ component: "input", key: "value", value: "Ada" }] },
      ],
      appeared: [],
      values: {},
    } as never)
    const { agent } = createRouteRuntime({ fetch: fakeFetch({}), ui })
    const events: RouteEvent[] = []
    agent.onEvent((e) => events.push(e))

    const result = await agent.act({
      steps: [
        { ref: "New password", action: "setValue", args: ["x"] },
        { ref: "Name", action: "setValue", args: ["Ada"] },
      ],
    })

    expect(result.ignored).toEqual([{ step: 0, ref: "c6" }])
    expect(events.at(-1)).toMatchObject({ type: "agent.called", method: "act", outcome: "ignored" })
  })

  it("does not report a step as ignored when the field already held that value", async () => {
    const ui = fakeUi(() => [
      {
        ref: "c5",
        component: "select",
        label: "Activity digest",
        items: [{ value: "daily", label: "Daily" }],
        actions: ["setValue"],
      },
    ])
    vi.mocked(ui.act).mockResolvedValue({
      ok: true,
      steps: [
        { step: 0, ref: "c4", result: false },
        { step: 1, ref: "c5", result: false },
      ],
      appeared: [],
      values: { "c4 Security alerts": false, "c5 Activity digest": "daily" },
    } as never)
    const { agent } = createRouteRuntime({ fetch: fakeFetch({}), ui })

    const result = await agent.act({
      steps: [
        { ref: "Security alerts", action: "setChecked", args: [false] },
        { ref: "Activity digest", action: "setValue", args: ["Daily"] },
      ],
    })

    expect(result.ignored).toEqual([])
  })

  it("reports a canceled change on a secret field", async () => {
    const ui = fakeUi(() => [])
    vi.mocked(ui.act).mockResolvedValue({
      ok: true,
      steps: [{ step: 0, ref: "c10", result: false }],
      appeared: [],
      values: { "c10 New password": "[redacted]" },
    } as never)
    const { agent } = createRouteRuntime({ fetch: fakeFetch({}), ui })

    const result = await agent.act({ steps: [{ ref: "New password", action: "setValue", args: ["agent-choice"] }] })

    expect(result.ignored).toEqual([{ step: 0, ref: "c10" }])
  })

  it("reports a press that handed off to the user", async () => {
    const fetch = fakeFetch({
      "/_route/act": () => ({
        status: "handoff",
        reason: "user-owned",
        capability: "account.change-password",
        surfaces,
      }),
    })
    const ui = fakeUi(() => [])
    const runtime = createRouteRuntime({ fetch, ui })
    // The page's button handler runs the capability as the agent, as useCapability does for an agent press.
    vi.mocked(ui.act).mockImplementation(async () => {
      await runtime.call("action", "account.change-password", {}, { actor: "agent" })
      return { ok: true, steps: [{ step: 0, ref: "c10", result: "Pressed" }], appeared: [], values: {} } as never
    })

    const result = await runtime.agent.act({ steps: [{ ref: "Change password", action: "press" }] })

    expect(result.events).toEqual([
      { type: "handoff.requested", capability: "account.change-password", reason: "user-owned" },
    ])
  })

  it("never puts input in trace events", async () => {
    const fetch = fakeFetch({ "/_route/act": () => ({ status: "ok", output: null }) })
    const { agent } = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const events: RouteEvent[] = []
    agent.onEvent((e) => events.push(e))
    await agent.act({ capability: "account.update-profile", input: { name: "private-value" } })
    expect(JSON.stringify(events)).not.toContain("private-value")
  })

  it("does not create the UI SDK bridge until it is used", () => {
    expect(() => createRouteRuntime({ fetch: fakeFetch({}) })).not.toThrow()
  })
})
