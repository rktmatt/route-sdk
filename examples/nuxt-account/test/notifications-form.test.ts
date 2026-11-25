import { createRouteSdk } from "@route-sdk/vue"
import { createAgent } from "@ui-sdk/vue/agent"
import { flushPromises, mount } from "@vue/test-utils"
import { afterEach, expect, test } from "vitest"
import NotificationsForm from "../app/components/NotificationsForm.vue"
import { fakeServer, type Call } from "./helpers"

const ui = createAgent()
const stored = { securityAlerts: true, productUpdates: false, digest: "weekly" }
let wrapper: ReturnType<typeof mount> | undefined

function setup() {
  const server = fakeServer(
    (call: Call) => {
      if (call.path.endsWith("/query")) return { status: "ok", output: stored }
      if (call.actor === "agent")
        return { status: "handoff", reason: "confirm", capability: call.body.capability, surfaces: [] }
      return { status: "ok", output: call.body.input }
    },
    { manifest: "route-sdk/1", capabilities: [{ id: "account.update-notifications", secretFields: [], surfaces: [] }] },
  )
  const sdk = createRouteSdk({ fetch: server.fetch, ui })
  return {
    ...server,
    sdk,
    mountForm: async () => {
      wrapper = mount(NotificationsForm, { global: { plugins: [sdk] }, attachTo: document.body })
      await flushPromises()
    },
  }
}

const state = (label: string) => ui.snapshot().find((c) => !c.offPage && c.label === label)

afterEach(() => wrapper?.unmount())

test("an agent can prepare the preferences but not save them", async () => {
  const { sdk, calls, mountForm } = setup()
  await mountForm()

  const prepared = await sdk.agent.act({
    steps: [
      { ref: "Security alerts", action: "setChecked", args: [false] },
      { ref: "Activity digest", action: "setValue", args: ["Daily"] },
    ],
  })
  expect(prepared.ok, prepared.error?.message).toBe(true)
  expect(prepared.ignored).toEqual([])
  expect(state("Security alerts")?.checked).toBe(false)
  expect(state("Activity digest")?.value).toBe("daily")

  const saved = await sdk.agent.act({ steps: [{ ref: "Save preferences", action: "press" }] })
  expect(saved.ok).toBe(false)
  expect(saved.error?.message).toMatch(/Needs a person/)
  expect(calls.filter((c) => c.path.endsWith("/act"))).toEqual([])
})

test("a handed-off call pre-fills the form over the stored values", async () => {
  const { sdk, mountForm } = setup()
  const result = await sdk.agent.act({
    capability: "account.update-notifications",
    input: { securityAlerts: false, digest: "daily", productUpdates: "yes please" },
    open: false,
  })
  expect(result.status).toBe("handoff")

  await mountForm()

  expect(state("Security alerts")?.checked).toBe(false)
  expect(state("Activity digest")?.value).toBe("daily")
  expect(state("Product updates")?.checked).toBe(false)
})

test("the user saves what the agent prepared", async () => {
  const { sdk, calls, mountForm } = setup()
  await sdk.agent.act({ capability: "account.update-notifications", input: { digest: "daily" }, open: false })
  await mountForm()

  await wrapper!.findAll("button[data-slot=button]").at(-1)!.trigger("click")
  await flushPromises()

  expect(calls.filter((c) => c.path.endsWith("/act")).map((c) => [c.actor, c.body.input])).toEqual([
    ["agent", { digest: "daily" }],
    ["user", { securityAlerts: true, productUpdates: false, digest: "daily" }],
  ])
  expect(wrapper!.text()).toContain("Preferences saved.")
})
