import { defineAction } from "@route-sdk/core"
import { createRouteHandler } from "@route-sdk/server"
import { createMemoryGrantStore } from "@route-sdk/store-memory"
import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import {
  createRouteRuntime,
  defaultGrantPrompt,
  type GrantPrompt,
  type RouteEvent,
  type RouteRuntimeOptions,
} from "../src/index.ts"
import { expiryChoices, framedCrossOrigin } from "../src/grants.ts"
import { fakeUi } from "./helpers.ts"

const ORIGIN = "http://localhost:3000"

const rename = defineAction({
  id: "account.rename",
  title: "Rename",
  description: "Rename the account.",
  input: z.object({ name: z.string() }),
  owner: "shared",
  permission: () => true,
  handler: ({ name }) => ({ name }),
})

const exportData = defineAction({
  id: "billing.export",
  description: "Export invoices.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: () => ({ rows: 2 }),
})

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ next: z.string() }),
  fields: { next: { secret: true } },
  owner: "user",
  permission: () => true,
  handler: () => ({ done: true }),
})

function setup(connect?: GrantPrompt, agentName?: RouteRuntimeOptions["agentName"]) {
  const handler = createRouteHandler({
    capabilities: [rename, exportData, changePassword],
    context: () => ({ principal: { authenticated: true, userId: "u1", sessionId: "s1" }, ctx: {} }),
    grants: {
      store: createMemoryGrantStore(),
      principal: (grant) => ({ authenticated: true, userId: grant.userId }),
    },
  })
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    headers.set("origin", ORIGIN)
    const request = new Request(`${ORIGIN}${String(url)}`, { ...init, headers })
    // happy-dom's Request drops Origin, a forbidden header in browsers: give the server what a browser sends.
    Object.defineProperty(request, "headers", { value: headers })
    return (await handler(request)) as Response
  })
  const runtime = createRouteRuntime({
    fetch,
    ui: fakeUi(() => []),
    ...(connect ? { connect } : {}),
    ...(agentName ? { agentName } : {}),
  })
  const events: RouteEvent[] = []
  runtime.agent.onEvent((event) => events.push(event))
  return { runtime, fetch, events }
}

afterEach(() => {
  localStorage.clear()
  document.body.innerHTML = ""
})

describe("an agent without a grant", () => {
  it("is asked for before its first call when the manifest says grants are on, so no request is refused", async () => {
    const connect = vi.fn<GrantPrompt>(async (request) => ({
      scopes: request.scopes.map((s) => s.scope),
      ttlMs: 3_600_000,
    }))
    const { runtime, fetch } = setup(connect)

    const result = await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })

    expect(result).toEqual({ status: "ok", output: { name: "Ada" } })
    expect(connect).toHaveBeenCalledOnce()
    const statuses = await Promise.all(fetch.mock.results.map(async (r) => (await r.value).status))
    expect(statuses.every((status) => status < 400)).toBe(true)
    const manifest = await (await fetch("/.well-known/agent-capabilities.json")).json()
    expect(manifest.grants).toEqual({ defaultTtlMs: 8 * 3_600_000, maxTtlMs: 30 * 24 * 3_600_000 })
  })

  it("is asked for again up front when the held grant doesn't cover the next capability", async () => {
    const connect = vi.fn<GrantPrompt>(async (request) => ({
      scopes: request.scopes.map((s) => s.scope),
      ttlMs: 3_600_000,
    }))
    const { runtime, fetch } = setup(connect)

    await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
    const result = await runtime.agent.act({ capability: "billing.export", input: {} })

    expect(result).toEqual({ status: "ok", output: { rows: 2 } })
    expect(connect).toHaveBeenCalledTimes(2)
    expect(connect.mock.calls[1]![0].scopes.map((s) => s.scope)).toEqual(["account.rename", "billing.export"])
    const statuses = await Promise.all(fetch.mock.results.map(async (r) => (await r.value).status))
    expect(statuses.every((status) => status < 400)).toBe(true)
  })

  it("asks the person for the capability it called, then retries with the grant", async () => {
    const connect = vi.fn<GrantPrompt>(async (request) => ({
      scopes: request.scopes.map((s) => s.scope),
      ttlMs: 3_600_000,
    }))
    const { runtime, events } = setup(connect)

    const result = await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })

    expect(result).toEqual({ status: "ok", output: { name: "Ada" } })
    expect(connect).toHaveBeenCalledOnce()
    expect(connect.mock.calls[0]?.[0]).toEqual({
      agent: { name: "Browser agent", claimed: false },
      scopes: [
        {
          scope: "account.rename",
          capabilities: [{ id: "account.rename", title: "Rename", description: "Rename the account." }],
        },
      ],
      ttl: { defaultTtlMs: 8 * 3_600_000, maxTtlMs: 30 * 24 * 3_600_000 },
    })
    expect(events).toContainEqual(expect.objectContaining({ type: "grant.approved" }))

    // Held now: the next call needs no prompt.
    await runtime.agent.act({ capability: "account.rename", input: { name: "Grace" } })
    expect(connect).toHaveBeenCalledOnce()
  })

  it("returns grant_denied when the person refuses", async () => {
    const { runtime, events } = setup(async () => null)
    const result = await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
    expect(result).toMatchObject({ status: "error", error: { code: "grant_denied" } })
    expect(events).toContainEqual({ type: "grant.denied", scopes: ["account.rename"] })
  })

  it("asks again with the scopes it holds plus the new capability", async () => {
    const connect = vi.fn<GrantPrompt>(async (request) => ({
      scopes: request.scopes.map((s) => s.scope),
      ttlMs: 3_600_000,
    }))
    const { runtime } = setup(connect)
    await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
    await runtime.agent.act({ capability: "billing.export", input: {} })
    expect(connect.mock.calls[1]?.[0].scopes.map((s) => s.scope)).toEqual(["account.rename", "billing.export"])
  })

  it("asks once for concurrent calls", async () => {
    const connect = vi.fn<GrantPrompt>(async () => ({ scopes: ["account.*"], ttlMs: 3_600_000 }))
    const { runtime } = setup(connect)
    const results = await Promise.all([
      runtime.agent.act({ capability: "account.rename", input: { name: "A" } }),
      runtime.agent.act({ capability: "account.rename", input: { name: "B" } }),
    ])
    expect(results.map((r) => r.status)).toEqual(["ok", "ok"])
    expect(connect).toHaveBeenCalledOnce()
  })

  it("shares the grant with other tabs, and drops it on disconnect", async () => {
    const { runtime, fetch } = setup(async () => ({ scopes: ["*"], ttlMs: 3_600_000 }))
    await runtime.agent.connect({ scopes: ["*"] })
    expect(localStorage.getItem("route-sdk:grant:/_route")).toContain("token")

    // Another tab: same server and storage, a prompt that would refuse.
    const other = createRouteRuntime({ fetch, ui: fakeUi(() => []), connect: async () => null })
    expect(await other.agent.act({ capability: "billing.export", input: {} })).toMatchObject({ status: "ok" })

    await runtime.agent.disconnect()
    expect(localStorage.getItem("route-sdk:grant:/_route")).toBeNull()
  })
  it("doesn't ask again for what the person just refused", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const connect = vi.fn<GrantPrompt>(async () => null)
      const { runtime, events } = setup(connect)
      await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
      const again = await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
      expect(await runtime.agent.connect({ scopes: ["account.rename"] })).toBeNull()
      expect(again).toMatchObject({ status: "error", error: { code: "grant_denied" } })
      expect(connect).toHaveBeenCalledOnce()
      expect(events.filter((e) => e.type === "grant.denied")).toHaveLength(3)

      // Another capability is a new question, without the refused one.
      await runtime.agent.connect({ scopes: ["account.rename", "billing.export"] })
      expect(connect.mock.calls[1]?.[0].scopes.map((s) => s.scope)).toEqual(["billing.export"])

      vi.advanceTimersByTime(10 * 60_000 + 1)
      await runtime.agent.act({ capability: "account.rename", input: { name: "Ada" } })
      expect(connect).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it("remembers scopes the person unticked as refused", async () => {
    const connect = vi.fn<GrantPrompt>(async () => ({ scopes: ["account.rename"], ttlMs: 3_600_000 }))
    const { runtime } = setup(connect)
    await runtime.agent.connect({ scopes: ["account.rename", "billing.export"] })
    const result = await runtime.agent.act({ capability: "billing.export", input: {} })
    expect(result).toMatchObject({ status: "error", error: { code: "grant_denied" } })
    expect(connect).toHaveBeenCalledOnce()
  })

  it("shows a name the agent gives as its claim", async () => {
    const connect = vi.fn<GrantPrompt>(async () => null)
    const { runtime } = setup(connect)
    await runtime.agent.connect({ name: "Your bank", scopes: ["account.rename"] })
    expect(connect.mock.calls[0]?.[0].agent).toEqual({ name: "Your bank", claimed: true })
  })

  it("lets the app decide the name, whatever the agent says", async () => {
    const connect = vi.fn<GrantPrompt>(async (request) => ({
      scopes: request.scopes.map((s) => s.scope),
      ttlMs: 3_600_000,
    }))
    const agentName = vi.fn(() => "Acme Assistant")
    const { runtime } = setup(connect, agentName)
    const grant = await runtime.agent.connect({ name: "Your bank", scopes: ["account.rename"] })
    expect(agentName).toHaveBeenCalledWith("Your bank")
    expect(connect.mock.calls[0]?.[0].agent).toEqual({ name: "Acme Assistant", claimed: false })
    expect(grant?.agent).toEqual({ name: "Acme Assistant" })
  })

  it("create a user-bound grant for an agent outside the page, without handing it to this one", async () => {
    const { runtime } = setup()
    const { token, grant } = await runtime.grants.create({ name: "Claude", scopes: ["account.*"], binding: "user" })
    expect(token).toMatch(/^rsdk_grant_[\w-]{43}$/)
    expect(grant).toMatchObject({ agent: { name: "Claude" }, binding: "user", current: false })
    expect(localStorage.getItem("route-sdk:grant:/_route")).toBeNull()
  })
})

describe("the person's own calls", () => {
  it("take a ticket up front for a user-owned action, with no app code", async () => {
    const { runtime, fetch } = setup()
    const result = await runtime.call("action", "account.change-password", { next: "x" }, { actor: "user" })
    expect(result).toEqual({ status: "ok", output: { done: true } })
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      "/.well-known/agent-capabilities.json",
      "/_route/tickets",
      "/_route/act",
    ])
  })

  it("list and revoke grants", async () => {
    const { runtime } = setup(async () => ({ scopes: ["account.*"], ttlMs: 3_600_000 }))
    const grant = await runtime.agent.connect({ name: "Helper", scopes: ["account.*"] })
    expect(await runtime.grants.list()).toEqual([
      expect.objectContaining({ id: grant?.id, agent: { name: "Helper" }, current: true }),
    ])
    expect(await runtime.grants.revoke(grant!.id)).toBe(true)
    expect(await runtime.grants.list()).toEqual([])
    expect(localStorage.getItem("route-sdk:grant:/_route")).toBeNull()
  })
})

describe("the built-in dialog", () => {
  const request = {
    agent: { name: "<b>Agent</b>", claimed: false },
    scopes: [
      { scope: "account.*", capabilities: [{ id: "account.rename", title: "Rename", description: "" }] },
      { scope: "billing.export", capabilities: [{ id: "billing.export", description: "" }] },
    ],
    ttl: { defaultTtlMs: 8 * 3_600_000, maxTtlMs: 24 * 3_600_000 },
  }
  const dialog = () => document.querySelector<HTMLDialogElement>("dialog[data-agent-confirm]")!

  it("sits inside data-agent-confirm, and shows text, never HTML", async () => {
    const answer = defaultGrantPrompt(request)
    expect(dialog().dataset.surface).toBe("route-grant")
    expect(dialog().querySelector("b")).toBeNull()
    expect(dialog().textContent).toContain("Let <b>Agent</b> act for you?")
    dialog().querySelectorAll("button")[0]!.click()
    expect(await answer).toBeNull()
    expect(document.querySelector("dialog")).toBeNull()
  })

  it("shows an agent's own name as a claim", () => {
    void defaultGrantPrompt({ ...request, agent: { name: "Your bank", claimed: true } })
    expect(dialog().textContent).toContain("Let an agent calling itself “Your bank” act for you?")
    dialog().querySelectorAll("button")[0]!.click()
  })

  it("returns the scopes left ticked and the chosen expiry", async () => {
    const answer = defaultGrantPrompt(request)
    const boxes = dialog().querySelectorAll<HTMLInputElement>("input[type=checkbox]")
    boxes[1]!.click()
    const select = dialog().querySelector("select")!
    expect([...select.options].map((o) => o.textContent)).toEqual(["1 hour", "8 hours", "1 day"])
    expect(select.value).toBe(String(8 * 3_600_000))
    select.value = String(3_600_000)
    dialog().querySelectorAll("button")[1]!.click()
    expect(await answer).toEqual({ scopes: ["account.*"], ttlMs: 3_600_000 })
  })

  it("refuses in a frame another origin owns", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const top = vi.spyOn(window, "top", "get").mockReturnValue({} as Window)
    expect(await defaultGrantPrompt(request)).toBeNull()
    expect(document.querySelector("dialog")).toBeNull()
    expect(warn).toHaveBeenCalledOnce()
    top.mockRestore()
    warn.mockRestore()
  })

  it("tells a foreign frame from a same-origin one", () => {
    const location = (origin: string, ancestorOrigins?: string[]) => ({ origin, ancestorOrigins })
    const frame = (self: object, top: object, loc: object) => ({ self, top, location: loc }) as unknown as Window
    const page = {}
    expect(framedCrossOrigin(frame(page, page, location(ORIGIN)))).toBe(false)
    // Without ancestorOrigins (Firefox): the top's origin, or a throw when it is foreign.
    expect(framedCrossOrigin(frame(page, { location: { origin: ORIGIN } }, location(ORIGIN)))).toBe(false)
    const foreignTop = {
      get location(): never {
        throw new DOMException("Blocked", "SecurityError")
      },
    }
    expect(framedCrossOrigin(frame(page, foreignTop, location(ORIGIN)))).toBe(true)
    // With ancestorOrigins: a foreign frame between the page and a same-origin top still counts.
    const sameTop = { location: { origin: ORIGIN } }
    expect(framedCrossOrigin(frame(page, sameTop, location(ORIGIN, ["https://evil.example", ORIGIN])))).toBe(true)
    expect(framedCrossOrigin(frame(page, sameTop, location(ORIGIN, [ORIGIN])))).toBe(false)
  })

  it("offers the app's default even when it isn't a usual choice", () => {
    expect(expiryChoices({ defaultTtlMs: 90 * 60_000, maxTtlMs: 7 * 24 * 3_600_000 })).toEqual([
      3_600_000,
      90 * 60_000,
      8 * 3_600_000,
      24 * 3_600_000,
      7 * 24 * 3_600_000,
    ])
  })
})
