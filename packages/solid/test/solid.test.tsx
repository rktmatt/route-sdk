import { createRouteRuntime } from "@route-sdk/client"
import { render } from "@solidjs/web"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RouteSdkProvider, useCapability, useHandoffDraft, useSurface } from "../src/index.ts"
import { actorOf, fakeFetch, fakeUi, liveServer } from "./fake.ts"

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  document.body.innerHTML = ""
})

const settle = () => new Promise((resolve) => setTimeout(resolve))

describe("@route-sdk/solid", () => {
  it("opens a registered surface on handoff and hands it the draft without secrets", async () => {
    const runtime = createRouteRuntime({ fetch: fakeFetch(), ui: fakeUi() })
    const onDraft = vi.fn()

    function Surface() {
      const [open, setOpen] = createSignal(false)
      useSurface("security.password", {
        embedded: () => {
          setOpen(true)
          flush()
        },
      })
      useHandoffDraft("account.change-password", onDraft)
      return (
        <Show when={open()}>
          <section data-surface="security.password">form</section>
        </Show>
      )
    }

    dispose = render(
      () => (
        <RouteSdkProvider runtime={runtime}>
          <Surface />
        </RouteSdkProvider>
      ),
      document.body,
    )
    await settle()

    const result = await runtime.agent.act({
      capability: "account.change-password",
      input: { currentPassword: "secret", newPassword: "proposed" },
    })

    expect(result).toMatchObject({ status: "handoff", opened: { surface: { id: "security.password" } } })
    await vi.waitFor(() => expect(onDraft).toHaveBeenCalledWith({ newPassword: "proposed" }))
  })

  it("unregisters the surface when the component goes away", async () => {
    const runtime = createRouteRuntime({ fetch: fakeFetch(), ui: fakeUi() })
    const register = vi.spyOn(runtime, "registerSurface")
    function Surface() {
      useSurface("security.password", { embedded: () => {} })
      return null
    }
    dispose = render(
      () => (
        <RouteSdkProvider runtime={runtime}>
          <Surface />
        </RouteSdkProvider>
      ),
      document.body,
    )
    await settle()
    expect(register).toHaveBeenCalledTimes(1)
    dispose()
    dispose = undefined
    await expect(runtime.agent.open("account.change-password")).rejects.toThrow(/can be opened/)
  })

  it("tracks pending and runs a press as whoever made it", async () => {
    const fetch = fakeFetch()
    let save!: ReturnType<typeof useCapability>
    function Form() {
      save = useCapability("account.change-password")
      return <p>{save.pending() ? "pending" : (save.result()?.status ?? "idle")}</p>
    }
    dispose = render(
      () => (
        <RouteSdkProvider fetch={fetch} ui={fakeUi()}>
          <Form />
        </RouteSdkProvider>
      ),
      document.body,
    )

    const running = save.run({ newPassword: "x" }, { source: "agent" })
    flush()
    expect(document.body.textContent).toBe("pending")
    await running
    flush()
    expect(document.body.textContent).toBe("handoff")
    expect(actorOf(fetch, 0)).toBe("agent")
  })

  it("keeps a live query current, restarts it when the input changes, and ends it on dispose", async () => {
    const server = liveServer()
    let setField!: (field: string) => void
    function Profile() {
      const [field, set] = createSignal("name")
      setField = set
      const profile = useCapability("account.profile", "query", { live: true, input: () => ({ field: field() }) })
      const output = () => {
        const current = profile.result()
        return current?.status === "ok" ? current.output : null
      }
      return <p>{profile.pending() ? "pending" : JSON.stringify(output())}</p>
    }
    dispose = render(
      () => (
        <RouteSdkProvider fetch={server.fetch} ui={fakeUi()}>
          <Profile />
        </RouteSdkProvider>
      ),
      document.body,
    )
    flush()
    await vi.waitFor(() => expect(server.inputs()).toEqual([{ field: "name" }]))
    expect(document.body.textContent).toBe("pending")

    server.push("Ada")
    await vi.waitFor(() => {
      flush()
      expect(document.body.textContent).toBe('"Ada"')
    })

    setField("email")
    flush()
    await vi.waitFor(() => expect(server.inputs()).toEqual([{ field: "name" }, { field: "email" }]))
    const live = server.fetch.mock.calls.filter(([url]) => String(url).includes("/live/"))
    expect(live[0]![1]!.signal!.aborted).toBe(true)

    dispose()
    dispose = undefined
    expect(live[1]![1]!.signal!.aborted).toBe(true)
  })
})
