import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { createElement, StrictMode, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RouteSdkProvider, useCapability, useHandoffDraft, useRouteAgent, useSurface } from "../src/index.ts"
import { actorOf, fakeFetch, fakeUi, liveServer } from "./fake.ts"

afterEach(cleanup)
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

function PasswordSurface({ onDraft }: { onDraft: (draft: Record<string, unknown>) => void }) {
  const [open, setOpen] = useState(false)
  useSurface("security.password", { embedded: () => setOpen(true) })
  useHandoffDraft("account.change-password", onDraft)
  return open ? createElement("section", { "data-surface": "security.password" }, "form") : null
}

describe("@route-sdk/react", () => {
  it("opens a registered surface on handoff and hands it the draft without secrets", async () => {
    const fetch = fakeFetch()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false
    const onDraft = vi.fn()
    let agent!: ReturnType<typeof useRouteAgent>
    function Grab() {
      agent = useRouteAgent()
      return null
    }
    render(
      createElement(
        RouteSdkProvider,
        { fetch, ui: fakeUi() },
        createElement(Grab),
        createElement(PasswordSurface, { onDraft }),
      ),
    )

    // Not inside act(): open() waits for React to render the surface, which act() would hold back.
    const result = await agent.act({
      capability: "account.change-password",
      input: { currentPassword: "secret", newPassword: "proposed" },
    })
    await waitFor(() => expect(onDraft).toHaveBeenCalled())

    expect(result).toMatchObject({ status: "handoff", opened: { surface: { id: "security.password" } } })
    expect(screen.getByText("form")).toBeTruthy()
    expect(onDraft).toHaveBeenCalledWith({ newPassword: "proposed" })
  })

  it("renders the manifest link", () => {
    render(createElement(RouteSdkProvider, { fetch: fakeFetch(), ui: fakeUi() }))
    expect(document.querySelector('link[rel="agent-capabilities"]')?.getAttribute("href")).toBe(
      "/.well-known/agent-capabilities.json",
    )
  })

  it("runs a press as whoever made it, and tracks pending", async () => {
    const fetch = fakeFetch()
    let save!: ReturnType<typeof useCapability>
    function Form() {
      save = useCapability("account.change-password")
      return createElement("p", null, save.pending ? "pending" : (save.result?.status ?? "idle"))
    }
    render(createElement(RouteSdkProvider, { fetch, ui: fakeUi() }, createElement(Form)))

    await act(() => save.run({ newPassword: "x" }))
    expect(actorOf(fetch, 0)).toBe("user")
    expect(screen.getByText("ok")).toBeTruthy()

    await act(() => save.run({ newPassword: "x" }, { source: "agent" }))
    expect(actorOf(fetch, 1)).toBe("agent")
    expect(screen.getByText("handoff")).toBeTruthy()
  })

  it("keeps a live query current, restarts it when the input changes, and ends it on unmount", async () => {
    const server = liveServer()
    let setField!: (field: string) => void
    function Profile() {
      const [field, set] = useState("name")
      setField = set
      const profile = useCapability("account.profile", "query", { live: true, input: { field } })
      const output = profile.result?.status === "ok" ? profile.result.output : null
      return createElement("p", null, profile.pending ? "pending" : JSON.stringify(output))
    }
    const { unmount } = render(
      createElement(RouteSdkProvider, { fetch: server.fetch, ui: fakeUi() }, createElement(Profile)),
    )
    expect(screen.getByText("pending")).toBeTruthy()
    await waitFor(() => expect(server.inputs()).toEqual([{ field: "name" }]))

    act(() => server.push("Ada"))
    await waitFor(() => expect(screen.getByText('"Ada"')).toBeTruthy())
    act(() => server.push("Grace"))
    await waitFor(() => expect(screen.getByText('"Grace"')).toBeTruthy())

    act(() => setField("email"))
    await waitFor(() => expect(server.inputs()).toEqual([{ field: "name" }, { field: "email" }]))
    const [, first] = server.fetch.mock.calls.find(([url]) => String(url).includes("live"))!
    expect(first!.signal!.aborted).toBe(true)

    unmount()
    expect(server.fetch.mock.calls.at(-1)![1]!.signal!.aborted).toBe(true)
  })

  it("refuses a live action", () => {
    function Bad() {
      useCapability("account.change-password", "action", { live: true })
      return null
    }
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(() =>
      render(createElement(RouteSdkProvider, { fetch: fakeFetch(), ui: fakeUi() }, createElement(Bad))),
    ).toThrow(/only queries can be live/)
    vi.mocked(console.error).mockRestore()
  })

  it("puts the runtime the tree uses on window, under StrictMode", () => {
    let agent!: ReturnType<typeof useRouteAgent>
    function Grab() {
      agent = useRouteAgent()
      return null
    }
    const { unmount } = render(
      createElement(
        StrictMode,
        null,
        createElement(
          RouteSdkProvider,
          { fetch: fakeFetch(), ui: fakeUi(), exposeOnWindow: true },
          createElement(Grab),
        ),
      ),
    )
    expect((window as { routeSdk?: unknown }).routeSdk).toBe(agent)
    unmount()
    expect("routeSdk" in window).toBe(false)
  })

  it("throws a helpful error outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    function Lost() {
      useRouteAgent()
      return null
    }
    expect(() => render(createElement(Lost))).toThrow(/RouteSdkProvider/)
  })
})
