import { createRouteSdk } from "@route-sdk/vue"
import { createAgent } from "@ui-sdk/vue/agent"
import { flushPromises, mount } from "@vue/test-utils"
import { afterEach, expect, test } from "vitest"
import ProfileForm from "../app/components/ProfileForm.vue"
import { fakeServer, type Call } from "./helpers"

const ui = createAgent()
const profile = { userId: "demo-user", name: "Demo User", email: "demo@example.com", timezone: "Europe/Paris" }
let wrapper: ReturnType<typeof mount> | undefined

afterEach(() => wrapper?.unmount())

test("the open profile page follows an update the agent made without it", async () => {
  const { fetch } = fakeServer((call: Call) =>
    call.path.endsWith("/query")
      ? { status: "ok", output: profile }
      : { status: "ok", output: { ...profile, ...(call.body.input as object) } },
  )
  const sdk = createRouteSdk({ fetch, ui })
  wrapper = mount(ProfileForm, { global: { plugins: [sdk] }, attachTo: document.body })
  await flushPromises()

  const result = await sdk.agent.act({ capability: "account.update-profile", input: { name: "Ada" } })
  await flushPromises()

  expect(result.status).toBe("ok")
  expect(ui.snapshot().find((c) => !c.offPage && c.label === "Display name")?.value).toBe("Ada")
  expect(wrapper.text()).toContain("Updated by your agent.")
})
