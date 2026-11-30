import { toolName } from "@route-sdk/core"
import type { DiscoverEntry } from "@route-sdk/core"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createRouteRuntime, type RouteRuntimeOptions } from "../src/index.ts"
import { OPEN_TOOL, toolDescription, toolInputSchema, toolResult, type WebMcpTool } from "../src/webmcp.ts"
import { fakeFetch, fakeUi } from "./helpers.ts"

function fakeModelContext() {
  const tools = new Map<string, { tool: WebMcpTool; signal?: AbortSignal }>()
  const context = {
    registerTool: vi.fn(async (tool: WebMcpTool, options?: { signal?: AbortSignal }) => {
      if (tools.has(tool.name) && !tools.get(tool.name)!.signal?.aborted) {
        throw new DOMException("duplicate", "InvalidStateError")
      }
      tools.set(tool.name, { tool, ...(options?.signal ? { signal: options.signal } : {}) })
    }),
    live: () => [...tools.values()].filter((t) => !t.signal?.aborted).map((t) => t.tool),
    tool: (name: string) => context.live().find((tool) => tool.name === name),
    names: () =>
      context
        .live()
        .map((tool) => tool.name)
        .toSorted(),
  }
  Object.defineProperty(document, "modelContext", { value: context, configurable: true })
  return context
}

afterEach(() => {
  delete (document as { modelContext?: unknown }).modelContext
  document.body.innerHTML = ""
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const annotations = { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true }
const passwordSchema = {
  type: "object",
  properties: { current: { type: "string" }, next: { type: "string" }, note: { type: "string" } },
  required: ["current", "next", "note"],
}

function entry(overrides: Partial<DiscoverEntry> & { id: string }): DiscoverEntry {
  return {
    kind: "query",
    version: 1,
    description: `Does ${overrides.id}.`,
    owner: "agent",
    inputSchema: { type: "object", properties: {} },
    annotations,
    secretFields: [],
    output: { agent: "full" },
    surfaces: [],
    available: true,
    mode: "execute",
    ...overrides,
  }
}

const profile = entry({ id: "account.profile" })
const updateProfile = entry({
  id: "account.update-profile",
  kind: "action",
  annotations: { ...annotations, readOnlyHint: false },
})
const changePassword = entry({
  id: "account.change-password",
  kind: "action",
  owner: "user",
  mode: "handoff",
  inputSchema: passwordSchema,
  secretFields: ["current", "next"],
  surfaces: [{ id: "password-form", kind: "page", href: "/settings/security" }],
})
const admin = entry({ id: "admin.users", available: false })

function setup(
  routes: Record<string, (init?: RequestInit) => unknown>,
  options: RouteRuntimeOptions = { webmcp: { uiTools: false } },
) {
  const fetch = fakeFetch(routes)
  const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []), ...options })
  return { fetch, runtime }
}

const discovering = (...entries: DiscoverEntry[]) => ({ "/_route/capabilities": () => ({ capabilities: entries }) })

describe("helpers", () => {
  it("adds the handoff note only for handoffs", () => {
    expect(toolDescription(profile)).toBe(profile.description)
    expect(toolDescription(changePassword)).toMatch(/must finish this themselves/)
  })

  it("drops secret fields from a handoff's schema", () => {
    expect(toolInputSchema(changePassword)).toEqual({
      type: "object",
      properties: { note: { type: "string" } },
      required: ["note"],
    })
    expect(toolInputSchema({ ...changePassword, mode: "execute" })).toBe(passwordSchema)
    expect(toolInputSchema(entry({ id: "a.none", inputSchema: null }))).toEqual({ type: "object", properties: {} })
  })

  it("shapes results", () => {
    expect(toolResult({ status: "ok", output: 1 })).toEqual({ status: "ok", output: 1 })
    expect(toolResult({ status: "error", error: { code: "x", message: "y" } })).toEqual({
      status: "error",
      error: { code: "x", message: "y" },
    })
    expect(
      toolResult({
        status: "handoff",
        reason: "confirm",
        capability: "a.b",
        surfaces: [],
        opened: { surface: { id: "s" }, components: [] },
      }),
    ).toMatchObject({ status: "handoff", reason: "confirm", surface: "s", components: [] })
  })
})

describe("registerWebMcp", () => {
  it("does nothing without document.modelContext", () => {
    const { fetch, runtime } = setup(discovering(profile))
    expect(runtime.webmcp).toBeDefined()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("does nothing when off", async () => {
    const context = fakeModelContext()
    const { runtime } = setup(discovering(profile), {})
    expect(runtime.webmcp).toBeUndefined()
    await Promise.resolve()
    expect(context.registerTool).not.toHaveBeenCalled()
  })

  it("registers available capabilities by id, with their annotations", async () => {
    const context = fakeModelContext()
    const { runtime } = setup(discovering(profile, updateProfile, admin))
    await runtime.webmcp!.refresh()

    // Model APIs take tool names without dots (`^[a-zA-Z0-9_-]+$`): `.` becomes `_` (review 9.2).
    expect(context.names()).toEqual(["account_profile", "account_update-profile"])
    expect(context.tool("account_update-profile")!.annotations).toEqual(updateProfile.annotations)
  })

  it("describes a handoff and leaves its secret fields out", async () => {
    const context = fakeModelContext()
    const { runtime } = setup(discovering(changePassword))
    await runtime.webmcp!.refresh()

    const tool = context.tool("account_change-password")!
    expect(tool.description).toMatch(/must finish this themselves/)
    expect(Object.keys(tool.inputSchema!.properties as object)).toEqual(["note"])
    expect(tool.inputSchema!.required).toEqual(["note"])
  })

  it("gives an entry without a schema an empty object schema", async () => {
    const context = fakeModelContext()
    const { runtime } = setup(discovering(entry({ id: "a.none", inputSchema: null })))
    await runtime.webmcp!.refresh()
    expect(context.tool("a_none")!.inputSchema).toEqual({ type: "object", properties: {} })
  })

  it("runs an action as the agent", async () => {
    const context = fakeModelContext()
    const { fetch, runtime } = setup({
      ...discovering(updateProfile),
      "/_route/act": () => ({ status: "ok", output: { name: "Ada" } }),
    })
    await runtime.webmcp!.refresh()

    const result = await context
      .tool("account_update-profile")!
      .execute({ name: "Ada" }, { signal: new AbortController().signal })

    expect(result).toEqual({ status: "ok", output: { name: "Ada" } })
    const call = fetch.mock.calls.find(([url]) => url === "/_route/act")!
    expect(new Headers(call[1]!.headers).get("route-actor")).toBe("agent")
  })

  it("resolves expected errors instead of rejecting", async () => {
    const context = fakeModelContext()
    const error = { code: "invalid_input", message: "Name is required." }
    const { runtime } = setup({
      ...discovering(updateProfile),
      "/_route/act": () => ({ status: "error", error }),
    })
    await runtime.webmcp!.refresh()

    await expect(
      context.tool("account_update-profile")!.execute({}, { signal: new AbortController().signal }),
    ).resolves.toEqual({ status: "error", error })
  })

  it("opens a handoff's surface when navigation stays in the page", async () => {
    const context = fakeModelContext()
    const navigate = vi.fn(() => {
      setTimeout(() => {
        const root = document.createElement("section")
        root.dataset.surface = "password-form"
        document.body.append(root)
      }, 10)
    })
    const { runtime } = setup(
      {
        ...discovering(changePassword),
        "/_route/act": () => ({
          status: "handoff",
          reason: "user-owned",
          capability: changePassword.id,
          surfaces: changePassword.surfaces,
        }),
      },
      { webmcp: { uiTools: false }, navigate },
    )
    await runtime.webmcp!.refresh()

    const result = await context
      .tool(toolName(changePassword.id))!
      .execute({}, { signal: new AbortController().signal })

    expect(navigate).toHaveBeenCalledWith("/settings/security")
    expect(result).toMatchObject({ status: "handoff", surface: "password-form", components: [] })
  })

  it("resolves a handoff before a full page load would end the call", async () => {
    const context = fakeModelContext()
    const { runtime } = setup({
      ...discovering(changePassword),
      "/_route/act": () => ({
        status: "handoff",
        reason: "user-owned",
        capability: changePassword.id,
        surfaces: changePassword.surfaces,
      }),
    })
    await runtime.webmcp!.refresh()
    const later = vi.spyOn(globalThis, "setTimeout")

    const result = await context
      .tool(toolName(changePassword.id))!
      .execute({}, { signal: new AbortController().signal })

    expect(result).toMatchObject({ status: "handoff", reason: "user-owned" })
    expect(result).not.toHaveProperty("surface")
    expect(later).toHaveBeenCalledWith(expect.any(Function), 0)
  })

  describe("a handoff whose form can't open here", () => {
    const dialogOnly = {
      ...changePassword,
      title: "Change password",
      surfaces: [{ id: "password-dialog", kind: "modal" as const }],
    }
    const handingOff = {
      ...discovering(dialogOnly),
      "/_route/act": () => ({
        status: "handoff",
        reason: "user-owned",
        capability: dialogOnly.id,
        surfaces: dialogOnly.surfaces,
      }),
    }

    it("is still a handoff, and says so, when navigation stays in the page", async () => {
      const context = fakeModelContext()
      const { runtime } = setup(handingOff, { webmcp: { uiTools: false }, navigate: vi.fn() })
      await runtime.webmcp!.refresh()
      const result = await context.tool(toolName(dialogOnly.id))!.execute({})
      expect(result).toMatchObject({
        status: "handoff",
        openError: expect.stringContaining("can be opened here"),
        message: expect.stringContaining('tell them to finish "Change password" in the app'),
      })
    })

    it("is still a handoff, and says so, before a full page load", async () => {
      const context = fakeModelContext()
      const { runtime } = setup(handingOff)
      await runtime.webmcp!.refresh()
      const result = await context.tool(toolName(dialogOnly.id))!.execute({})
      expect(result).toMatchObject({ status: "handoff", message: expect.stringContaining("couldn't be opened here") })
      expect(result).toHaveProperty("openError")
    })

    it("resolves through the bridge instead of rejecting", async () => {
      const { runtime } = setup(handingOff, { navigate: vi.fn() })
      const result = await runtime.agent.act({ capability: dialogOnly.id })
      expect(result).toMatchObject({ status: "handoff", openError: expect.any(String) })
      expect(result).not.toHaveProperty("opened")
    })
  })

  it("says a deferred form is opening, not open", async () => {
    const context = fakeModelContext()
    const { runtime } = setup({
      ...discovering(changePassword),
      "/_route/act": () => ({
        status: "handoff",
        reason: "user-owned",
        capability: changePassword.id,
        surfaces: changePassword.surfaces,
      }),
    })
    await runtime.webmcp!.refresh()
    const result = await context.tool(toolName(changePassword.id))!.execute({})
    expect(result).toMatchObject({ message: expect.stringContaining("Its form opens for them now.") })
  })

  it("runs a call whose client carries no signal", async () => {
    const context = fakeModelContext()
    const { runtime } = setup({
      ...discovering(profile),
      "/_route/query": () => ({ status: "ok", output: 1 }),
    })
    await runtime.webmcp!.refresh()
    expect(await context.tool(toolName(profile.id))!.execute({}, {})).toEqual({ status: "ok", output: 1 })
    expect(await context.tool(toolName(profile.id))!.execute({})).toEqual({ status: "ok", output: 1 })
  })

  it("replaces the tool set on refresh", async () => {
    const context = fakeModelContext()
    let entries = [profile]
    const { runtime } = setup({ "/_route/capabilities": () => ({ capabilities: entries }) })
    await runtime.webmcp!.refresh()
    const before = context.registerTool.mock.calls[0]![1]!.signal!

    entries = [updateProfile]
    await runtime.webmcp!.refresh()

    expect(before.aborted).toBe(true)
    expect(context.names()).toEqual(["account_update-profile"])
  })

  it("keeps the previous tools when discovery fails", async () => {
    const context = fakeModelContext()
    let fail = false
    const { runtime } = setup({
      "/_route/capabilities": () => {
        if (fail) throw new Error("down")
        return { capabilities: [profile] }
      },
    })
    await runtime.webmcp!.refresh()
    fail = true
    await runtime.webmcp!.refresh()
    expect(context.names()).toEqual(["account_profile"])
  })

  it("refreshes after an action completes", async () => {
    vi.useFakeTimers()
    const context = fakeModelContext()
    let entries = [profile]
    const { runtime } = setup({
      "/_route/capabilities": () => ({ capabilities: entries }),
      "/_route/act": () => ({ status: "ok", output: null }),
    })
    await runtime.webmcp!.refresh()

    entries = [profile, updateProfile]
    await runtime.call("action", "auth.login", {}, { actor: "user" })
    expect(context.names()).toEqual(["account_profile"])
    await vi.advanceTimersByTimeAsync(250)
    await runtime.webmcp!.refresh()

    expect(context.names()).toEqual(["account_profile", "account_update-profile"])
  })

  it("registers route_open for capabilities with surfaces", async () => {
    const context = fakeModelContext()
    const { runtime } = setup(discovering(profile, changePassword))
    await runtime.webmcp!.refresh()

    const open = context.tool(OPEN_TOOL)!
    expect(open.inputSchema).toMatchObject({ properties: { capability: { enum: [changePassword.id] } } })
    expect(open.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true })
  })

  it("does not register route_open when nothing has a surface", async () => {
    const context = fakeModelContext()
    const { runtime } = setup(discovering(profile))
    await runtime.webmcp!.refresh()
    expect(context.tool(OPEN_TOOL)).toBeUndefined()
  })

  it("leaves no live tools after stop", async () => {
    const context = fakeModelContext()
    const { runtime } = setup(discovering(profile, changePassword))
    await runtime.webmcp!.refresh()
    runtime.webmcp!.stop()
    expect(context.live()).toEqual([])
  })

  it("stays quiet when the site turned WebMCP off", async () => {
    const context = fakeModelContext()
    context.registerTool.mockRejectedValue(new DOMException("off", "NotAllowedError"))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { runtime } = setup(discovering(profile))
    await runtime.webmcp!.refresh()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(warn).not.toHaveBeenCalled()
  })

  it("registers UI SDK's tools unless told not to", async () => {
    const context = fakeModelContext()
    const { runtime } = setup(discovering(profile), { webmcp: true })
    await runtime.webmcp!.refresh()
    expect(context.names()).toEqual(["account_profile", "act", "query", "snapshot"])
    runtime.webmcp!.stop()

    const quiet = fakeModelContext()
    const other = setup(discovering(profile))
    await other.runtime.webmcp!.refresh()
    expect(quiet.names()).toEqual(["account_profile"])
  })
})
