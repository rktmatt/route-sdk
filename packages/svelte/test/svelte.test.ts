import { createRouteRuntime } from "@route-sdk/client"
import { flushSync, mount, unmount } from "svelte"
import { afterEach, describe, expect, it, vi } from "vitest"
import LiveRoot from "./LiveRoot.svelte"
import Root from "./Root.svelte"
import { actorOf, fakeFetch, fakeUi, liveServer } from "./fake.ts"

let app: Record<string, unknown> | undefined
afterEach(() => {
  if (app) void unmount(app)
  app = undefined
  document.body.innerHTML = ""
})

function setup() {
  const fetch = fakeFetch()
  const runtime = createRouteRuntime({ fetch, ui: fakeUi() })
  const onDraft = vi.fn()
  app = mount(Root, { target: document.body, props: { runtime, onDraft } })
  flushSync()
  return { fetch, runtime, onDraft }
}

describe("@route-sdk/svelte", () => {
  it("opens a registered surface on handoff and hands it the draft without secrets", async () => {
    const { runtime, onDraft } = setup()

    const result = await runtime.agent.act({
      capability: "account.change-password",
      input: { currentPassword: "secret", newPassword: "proposed" },
    })

    expect(result).toMatchObject({ status: "handoff", opened: { surface: { id: "security.password" } } })
    await vi.waitFor(() => expect(onDraft).toHaveBeenCalledWith({ newPassword: "proposed" }))
  })

  it("tracks pending and the result reactively", async () => {
    const { fetch } = setup()
    const status = () => document.querySelector('[data-testid="status"]')!.textContent

    document.querySelector("button")!.click()
    flushSync()
    expect(status()).toBe("pending")
    await vi.waitFor(() => expect(status()).toBe("ok"))
    expect(actorOf(fetch, 0)).toBe("user")
  })

  it("keeps a live query current while shown, restarts it on a new input, and ends it on unmount", async () => {
    const server = liveServer()
    const runtime = createRouteRuntime({ fetch: server.fetch, ui: fakeUi() })
    const mounted = mount(LiveRoot, { target: document.body, props: { runtime } })
    flushSync()
    const text = () => document.querySelector('[data-testid="live"]')!.textContent
    expect(text()).toBe("pending")
    await vi.waitFor(() => expect(server.inputs()).toEqual([{ field: "name" }]))

    server.push("Ada")
    await vi.waitFor(() => expect(text()).toBe('"Ada"'))
    server.push("Grace")
    await vi.waitFor(() => expect(text()).toBe('"Grace"'))

    ;(document.querySelector('[data-testid="switch"]') as HTMLButtonElement).click()
    flushSync()
    await vi.waitFor(() => expect(server.inputs()).toEqual([{ field: "name" }, { field: "email" }]))
    const live = server.fetch.mock.calls.filter(([url]) => String(url).includes("/live/"))
    expect(live[0]![1]!.signal!.aborted).toBe(true)

    await unmount(mounted)
    await vi.waitFor(() => expect(live[1]![1]!.signal!.aborted).toBe(true))
  })
})
