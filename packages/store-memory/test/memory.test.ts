import { createEvent } from "@route-sdk/core"
import { expect, it, vi } from "vitest"
import { createMemoryStore } from "../src/index.ts"

const draft = (workflowId: string) => createEvent({ workflowId, type: "workflow.started", actor: { kind: "system" } })

it("uses the given clock", async () => {
  const store = createMemoryStore({ now: () => new Date("2026-01-01T00:00:00.000Z") })
  const [stored] = await store.append("wf", [draft("wf")])
  expect(stored?.at).toBe("2026-01-01T00:00:00.000Z")
})

it("forgets everything on clear, and keeps subscriptions", async () => {
  const store = createMemoryStore()
  const seen: number[] = []
  store.subscribe("wf", { audience: "user" }, (event) => seen.push(event.seq))
  await store.append("wf", [draft("wf")])
  await store.checkpoint("wf", { seq: 1, state: {} })

  store.clear()
  expect(await store.latest("wf")).toBeNull()
  await store.append("wf", [draft("wf")])

  expect(seen).toEqual([1, 1])
})

it("keeps delivering to other subscribers when one throws", async () => {
  const store = createMemoryStore()
  const seen: number[] = []
  const error = vi.spyOn(console, "error").mockImplementation(() => {})
  store.subscribe("wf", { audience: "user" }, () => {
    throw new Error("listener failed")
  })
  store.subscribe("wf", { audience: "user" }, (event) => seen.push(event.seq))
  await store.append("wf", [draft("wf")])
  expect(seen).toEqual([1])
  expect(error).toHaveBeenCalledOnce()
  error.mockRestore()
})

it("marks itself as holding simulation data only", () => {
  expect(createMemoryStore().simulation).toBe(true)
})
