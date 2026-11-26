import { createRouteRuntime } from "@route-sdk/client"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import {
  createRouteSdk,
  defineRouteSurface,
  onHandoffDraft,
  runCapability,
  setRouteRuntime,
  watchCapability,
} from "../src/index.ts"
import { actorOf, fakeFetch, fakeUi, liveServer, manifest } from "./fake.ts"

beforeAll(() => defineRouteSurface())
afterEach(() => {
  document.body.innerHTML = ""
  document.head.innerHTML = ""
})

function setup(kind = "embedded") {
  const fetch = fakeFetch()
  manifest.capabilities[0]!.surfaces[0]!.kind = kind
  const runtime = createRouteRuntime({ fetch, ui: fakeUi() })
  setRouteRuntime(runtime)
  return { fetch, runtime }
}

describe("<route-surface>", () => {
  it("shows an embedded surface on handoff and dispatches the draft without secrets", async () => {
    const { runtime } = setup()
    document.body.innerHTML = `<route-surface surface="security.password" capability="account.change-password" hidden><form></form></route-surface>`
    const element = document.querySelector("route-surface")!
    expect(element.hasAttribute("data-surface")).toBe(false)
    const drafts: unknown[] = []
    element.addEventListener("route-draft", (event) => drafts.push(event.detail))

    const result = await runtime.agent.act({
      capability: "account.change-password",
      input: { currentPassword: "secret", newPassword: "proposed" },
    })

    expect(result).toMatchObject({ status: "handoff", opened: { surface: { id: "security.password" } } })
    expect(element.hidden).toBe(false)
    expect(element.getAttribute("data-surface")).toBe("security.password")
    expect(drafts).toEqual([{ capability: "account.change-password", draft: { newPassword: "proposed" } }])
  })

  it("opens the dialog of a modal surface and drops data-surface when it closes", async () => {
    const { runtime } = setup("modal")
    document.body.innerHTML = `<route-surface surface="security.password" kind="modal"><dialog></dialog></route-surface>`
    const element = document.querySelector("route-surface")!
    const dialog = element.querySelector("dialog")!
    // happy-dom may lack showModal(): open the dialog the way it would.
    Object.defineProperty(dialog, "showModal", {
      value: () => {
        dialog.open = true
      },
    })

    await runtime.agent.act({ capability: "account.change-password", input: {} })
    expect(dialog.open).toBe(true)
    expect(element.getAttribute("data-surface")).toBe("security.password")

    dialog.close()
    await vi.waitFor(() => expect(element.hasAttribute("data-surface")).toBe(false))
  })

  it("unregisters when removed", async () => {
    const { runtime } = setup()
    document.body.innerHTML = `<route-surface surface="security.password" hidden></route-surface>`
    document.querySelector("route-surface")!.remove()
    await expect(runtime.agent.open("account.change-password")).rejects.toThrow(/can be opened/)
  })
})

describe("helpers", () => {
  it("runs a press as whoever made it", async () => {
    const { fetch } = setup()
    await runCapability("account.change-password", {}, { source: "agent" })
    await runCapability("account.change-password", {})
    expect([actorOf(fetch, 0), actorOf(fetch, 1)]).toEqual(["agent", "user"])
  })

  it("follows a live query as the user until stopped", async () => {
    const server = liveServer()
    setRouteRuntime(createRouteRuntime({ fetch: server.fetch, ui: fakeUi() }))
    const results: unknown[] = []
    const stop = watchCapability("account.profile", { field: "name" }, (result) => results.push(result))
    await vi.waitFor(() => expect(server.inputs()).toEqual([{ field: "name" }]))
    expect(actorOf(server.fetch, 0)).toBe("user")
    server.push("Ada")
    await vi.waitFor(() => expect(results).toEqual([{ status: "ok", output: "Ada" }]))
    stop()
    expect(server.fetch.mock.calls[0]![1]!.signal!.aborted).toBe(true)
  })

  it("delivers drafts that arrive while listening", async () => {
    const { runtime } = setup()
    const apply = vi.fn()
    const stop = onHandoffDraft("account.change-password", apply)
    await runtime.agent.act({ capability: "account.change-password", input: { newPassword: "p" }, open: false })
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith({ newPassword: "p" }))
    stop()
  })

  it("adds the manifest link once", () => {
    createRouteSdk({ fetch: fakeFetch(), ui: fakeUi() })
    createRouteSdk({ fetch: fakeFetch(), ui: fakeUi() })
    expect(document.querySelectorAll('link[rel="agent-capabilities"]')).toHaveLength(1)
  })
})
