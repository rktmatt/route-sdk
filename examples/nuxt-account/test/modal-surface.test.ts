import { createRouteSdk } from "@route-sdk/vue"
import { createAgent } from "@ui-sdk/vue/agent"
import { flushPromises, mount } from "@vue/test-utils"
import { afterEach, expect, test, vi } from "vitest"
import { defineComponent, h } from "vue"
import NotificationsForm from "../app/components/NotificationsForm.vue"
import { fakeServer, type Call } from "./helpers"

const ui = createAgent()
const surfaces = [
  { id: "notifications-form", kind: "page", href: "/settings/notifications" },
  { id: "notifications-form", kind: "modal" },
]
const stored = { securityAlerts: true, productUpdates: false, digest: "weekly" }
const mounted: ReturnType<typeof mount>[] = []

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

// What CapabilityModal renders, without Nuxt UI's overlay: the form inside its surface root.
const Modal = defineComponent(() => () => h("div", { "data-surface": "notifications-form" }, [h(NotificationsForm)]))

function setup() {
  const server = fakeServer(
    (call: Call) => {
      if (call.path.endsWith("/query")) return { status: "ok", output: stored }
      return { status: "handoff", reason: "confirm", capability: call.body.capability, surfaces }
    },
    {
      manifest: "route-sdk/2",
      capabilities: [{ id: "account.update-notifications", secretFields: [], surfaces }],
    },
  )
  const navigate = vi.fn()
  const sdk = createRouteSdk({ fetch: server.fetch, ui, navigate })
  // The page the agent is on: something else, with its own field.
  const Page = defineComponent(() => () => h("input", { "aria-label": "Search" }))
  mounted.push(mount(Page, { global: { plugins: [sdk] }, attachTo: document.body }))
  sdk.runtime.registerSurface("notifications-form", {
    modal: () => {
      mounted.push(mount(Modal, { global: { plugins: [sdk] }, attachTo: document.body }))
      return new Promise(() => {}) // Settles on close, like Nuxt UI's overlay.open().
    },
  })
  return { sdk, navigate }
}

test("a handoff opens the modal without navigating, pre-filled with the agent's draft", async () => {
  const { sdk, navigate } = setup()

  const result = await sdk.agent.act({
    capability: "account.update-notifications",
    input: { securityAlerts: false, digest: "daily" },
  })
  await flushPromises()

  expect(navigate).not.toHaveBeenCalled()
  expect(result.status).toBe("handoff")
  expect(result.opened?.surface.kind).toBe("modal")
  const state = (label: string) => ui.snapshot().find((c) => !c.offPage && c.label === label)
  expect(state("Security alerts")?.checked).toBe(false)
  expect(state("Activity digest")?.value).toBe("daily")
})

test("open() returns the modal's components, not the page behind it", async () => {
  const { sdk } = setup()

  const opened = await sdk.agent.open("account.update-notifications")

  const labels = opened.components.map((c) => c.label)
  expect(labels).toEqual(expect.arrayContaining(["Security alerts", "Activity digest", "Save preferences"]))
  expect(labels).not.toContain("Search")
})
