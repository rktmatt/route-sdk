import { createRouteRuntime } from "@route-sdk/client"
import { flushSync, mount, unmount } from "svelte"
import { afterEach, describe, expect, it, vi } from "vitest"
import Root from "./Root.svelte"
import { actorOf, fakeFetch, fakeUi } from "./fake.ts"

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
})
