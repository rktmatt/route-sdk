import { createApp, defineComponent, effectScope, h, nextTick } from "vue"
import { describe, expect, it, vi } from "vitest"
import { createRouteSdk, useCapability, useHandoffDraft, useRouteEvent } from "../src/index.ts"

const manifest = {
  manifest: "route-sdk/2",
  capabilities: [{ id: "account.update-notifications", secretFields: ["pin"], surfaces: [] }],
}

function fakeFetch() {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === "/.well-known/agent-capabilities.json") return Response.json(manifest)
    const actor = new Headers(init?.headers).get("route-actor")
    return actor === "agent"
      ? Response.json(
          { status: "handoff", reason: "confirm", capability: "account.update-notifications", surfaces: [] },
          { status: 202 },
        )
      : Response.json({ status: "ok", output: { saved: true } })
  })
}

const fakeUi = () => ({
  snapshot: () => [],
  act: vi.fn(async () => ({ ok: true, steps: [], appeared: [], values: {} })),
  query: vi.fn(async () => []),
  subscribe: vi.fn(() => () => {}),
  tools: [],
})

function mount(setup: () => void, sdk: ReturnType<typeof createRouteSdk>) {
  const app = createApp(defineComponent({ setup: () => (setup(), () => h("div")) }))
  app.use(sdk)
  app.mount(document.createElement("div"))
  return app
}

describe("@route-sdk/vue", () => {
  it("applies the draft even when loading current values fails", async () => {
    const sdk = createRouteSdk({ fetch: fakeFetch(), ui: fakeUi() })
    await sdk.agent.act({
      capability: "account.update-notifications",
      input: { digest: "daily", pin: "1" },
      open: false,
    })
    const apply = vi.fn()
    const app = mount(
      () =>
        useHandoffDraft("account.update-notifications", apply, { after: () => Promise.reject(new Error("offline")) }),
      sdk,
    )
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith({ digest: "daily" }))
    app.unmount()
  })

  it("runs a press as the user, and tracks pending and result", async () => {
    const fetch = fakeFetch()
    const sdk = createRouteSdk({ fetch, ui: fakeUi() })
    let save!: ReturnType<typeof useCapability>
    const app = mount(() => {
      save = useCapability("account.update-notifications")
    }, sdk)
    const running = save.run({ digest: "daily" }, { source: "mouse" })
    expect(save.pending.value).toBe(true)
    await running
    await nextTick()
    expect(save.pending.value).toBe(false)
    expect(save.result.value).toEqual({ status: "ok", output: { saved: true } })
    expect(new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("route-actor")).toBe("user")
    app.unmount()
  })

  it("listens to route events until the component unmounts, or until stopped (review 9.4)", async () => {
    const sdk = createRouteSdk({ fetch: fakeFetch(), ui: fakeUi() })
    const seen: string[] = []
    const app = mount(() => useRouteEvent((event) => seen.push(event.type)), sdk)
    await sdk.agent.act({ capability: "account.update-notifications", input: {} }).catch(() => {})
    expect(seen.length).toBeGreaterThan(0)
    app.unmount()
    const before = seen.length
    await sdk.agent.act({ capability: "account.update-notifications", input: {} }).catch(() => {})
    expect(seen.length).toBe(before)

    // In an effect scope with the app's context, as a Pinia store runs; and stopped by hand.
    const host = createApp({ render: () => null }).use(sdk)
    const scope = effectScope()
    const other: string[] = []
    let stop!: () => void
    host.runWithContext(() =>
      scope.run(() => {
        stop = useRouteEvent((event) => other.push(event.type))
      }),
    )
    stop()
    await sdk.agent.act({ capability: "account.update-notifications", input: {} }).catch(() => {})
    expect(other).toEqual([])
    scope.stop()
  })
})
