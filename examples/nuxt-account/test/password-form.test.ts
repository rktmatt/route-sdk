import { createRouteSdk } from "@route-sdk/vue"
import { createAgent } from "@ui-sdk/vue/agent"
import { flushPromises, mount } from "@vue/test-utils"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import PasswordChangeForm from "../app/components/PasswordChangeForm.vue"

const agent = createAgent()
let calls: { actor: string | null; body: { capability: string; input: Record<string, string> } }[]
let wrapper: ReturnType<typeof mount> | undefined

beforeEach(() => {
  calls = []
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const actor = new Headers(init?.headers).get("route-actor")
    calls.push({ actor, body: JSON.parse(String(init?.body)) })
    return actor === "agent"
      ? Response.json(
          { status: "handoff", reason: "user-owned", capability: "account.change-password", surfaces: [] },
          { status: 202 },
        )
      : Response.json({ status: "ok", output: { sessionsRevoked: 2 } })
  })
  const sdk = createRouteSdk({ fetch, ui: agent })
  wrapper = mount(PasswordChangeForm, { global: { plugins: [sdk] }, attachTo: document.body })
})

afterEach(() => {
  wrapper?.unmount()
})

function input(label: string) {
  const element = [...document.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)
  if (!element?.htmlFor) throw new Error(`No label "${label}"`)
  return wrapper!.get<HTMLInputElement>(`#${CSS.escape(element.htmlFor)}`)
}

test("an agent can see every control by name", () => {
  const labels = agent
    .snapshot()
    .filter((c) => !c.offPage)
    .map((c) => c.label)
  expect(labels).toEqual(
    expect.arrayContaining(["Current password", "New password", "Confirm password", "Change password"]),
  )
})

test("an agent cannot fill the password fields", async () => {
  const result = await agent.act({
    steps: [{ ref: "New password", action: "setValue", args: ["agent-chosen-password"] }],
  })
  await flushPromises()
  expect(result.error).toBeUndefined()
  expect(result.steps[0]?.ref).toBe(agent.snapshot().find((c) => c.label === "New password")?.ref)
  expect(input("New password").element.value).toBe("")
})

test("an agent pressing submit runs as the agent and is handed back to the user", async () => {
  await agent.act({ steps: [{ ref: "Change password", action: "press" }] })
  await flushPromises()
  expect(calls.map((c) => c.actor)).toEqual(["agent"])
  expect(wrapper!.text()).toContain("submit this for you")
})

test("the user changes the password", async () => {
  await input("Current password").setValue("old-password")
  await input("New password").setValue("a-much-longer-password")
  await input("Confirm password").setValue("a-much-longer-password")
  await wrapper!.get("button[data-slot=button]").trigger("click")
  await flushPromises()

  expect(calls).toEqual([
    {
      actor: "user",
      body: {
        capability: "account.change-password",
        input: { current: "old-password", next: "a-much-longer-password" },
      },
    },
  ])
  expect(wrapper!.text()).toContain("Password changed. 2 other sessions were signed out.")
  expect(input("New password").element.value).toBe("")
})

test("mismatched passwords never reach the server", async () => {
  await input("New password").setValue("a-much-longer-password")
  await input("Confirm password").setValue("something-else-entirely")
  await wrapper!.get("button[data-slot=button]").trigger("click")
  await flushPromises()

  expect(calls).toEqual([])
  expect(wrapper!.text()).toContain("The passwords don't match.")
})
