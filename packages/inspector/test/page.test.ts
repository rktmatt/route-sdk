// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { createInspector } from "../src/index.ts"
import { recorded } from "./fixtures.ts"

/** Load the inspector's page into this document and run its script against the handler. */
async function open(inspector: ReturnType<typeof createInspector>) {
  const html = await (await inspector(new Request("http://localhost:3000/_route/inspector")))!.text()
  const doc = new DOMParser().parseFromString(html, "text/html")
  const script = doc.querySelector("script")?.textContent ?? ""
  doc.querySelector("script")?.remove()
  document.head.innerHTML = doc.head.innerHTML
  document.body.innerHTML = doc.body.innerHTML
  vi.stubGlobal("fetch", (url: string) => inspector(new Request(new URL(url, "http://localhost:3000"))))
  // oxlint-disable-next-line typescript/no-implied-eval -- the page's own script, the code under test, run as a browser would.
  new Function(script)()
}

const byId = (id: string) => document.getElementById(id)!

afterEach(() => {
  vi.unstubAllGlobals()
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

describe("the inspector page", () => {
  it("lists workflows, opens one, and rebuilds at the selected event", async () => {
    const { store, recovering, finish } = await recorded()
    await finish()
    await open(createInspector({ token: false, store }))

    await vi.waitFor(() => expect(byId("list").children).toHaveLength(2))
    const item = [...byId("list").children].find((li) => (li as HTMLElement).dataset.id === recovering) as HTMLElement
    item.click()

    await vi.waitFor(() => expect(byId("wf-status").textContent).toBe("completed"))
    const rows = [...byId("timeline").children] as HTMLElement[]
    expect(rows.map((row) => row.querySelector(".type")?.textContent)).toContain("handoff.opened")
    expect(byId("detail").textContent).toContain("matches the events up to it")

    rows.find((row) => row.dataset.seq === "1")?.click()
    await vi.waitFor(() => expect(byId("detail").textContent).toContain("Event #1 · workflow.started"))
  })

  it("shows redacted fields by name, and data as text, never as markup", async () => {
    const { store, recovering, finish } = await recorded()
    await finish()
    await open(createInspector({ token: false, store }))
    ;(byId("open-id") as HTMLInputElement).value = recovering
    byId("open").dispatchEvent(new Event("submit", { cancelable: true }))

    await vi.waitFor(() => expect(byId("timeline").children.length).toBeGreaterThan(3))
    const requested = [...byId("timeline").children].find(
      (row) => row.textContent?.includes("action.requested") && row.textContent.includes("change-password"),
    ) as HTMLElement
    requested.click()
    await vi.waitFor(() =>
      expect([...document.querySelectorAll(".chip")].map((c) => c.textContent)).toEqual(["current", "next"]),
    )
  })

  it("shows workflows recorded after it loaded", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { store, finish } = await recorded()
    await finish()
    const empty = createInspector({ token: false, store: { ...store, list: async () => ({ workflows: [] }) } })
    const inspector = createInspector({ token: false, store })
    let current = empty
    await open(((request: Request) => current(request)) as ReturnType<typeof createInspector>)
    await vi.waitFor(() => expect(byId("list-note").textContent).toBe("No workflows yet."))

    current = inspector
    await vi.advanceTimersByTimeAsync(3000)
    await vi.waitFor(() => expect(byId("list").children).toHaveLength(2))
    vi.useRealTimers()
  })

  it("switches audience", async () => {
    const { store, recovering } = await recorded()
    await open(createInspector({ token: false, store }))
    ;(byId("open-id") as HTMLInputElement).value = recovering
    byId("open").dispatchEvent(new Event("submit", { cancelable: true }))
    await vi.waitFor(() => expect(byId("workflow").hidden).toBe(false))

    ;(document.querySelector('[data-audience="agent"]') as HTMLElement).click()
    await vi.waitFor(() => expect(byId("audience-note").textContent).toContain("What the agent may see"))
    expect(document.querySelector('[data-audience="agent"]')?.getAttribute("aria-checked")).toBe("true")
  })

  it("says when a workflow doesn't exist", async () => {
    const { store } = await recorded()
    await open(createInspector({ token: false, store }))
    ;(byId("open-id") as HTMLInputElement).value = "wf_<b>nope</b>"
    byId("open").dispatchEvent(new Event("submit", { cancelable: true }))
    await vi.waitFor(() => expect(byId("error").textContent).toContain('No events for workflow "wf_<b>nope</b>"'))
    expect(byId("error").querySelector("b")).toBeNull()
  })
})
