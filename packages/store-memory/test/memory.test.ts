import { createEvent } from "@route-sdk/core"
import { describe, expect, it, vi } from "vitest"
import { createMemoryGrantStore, createMemoryStore } from "../src/index.ts"

const draft = (workflowId: string) => createEvent({ workflowId, type: "workflow.started", actor: { kind: "system" } })

it("uses the given clock", async () => {
  const store = createMemoryStore({ now: () => new Date("2026-01-01T00:00:00.000Z") })
  const [stored] = await store.append("wf", [draft("wf")])
  expect(stored?.at).toBe("2026-01-01T00:00:00.000Z")
})

it("forgets everything on clear, and keeps subscriptions", async () => {
  const store = createMemoryStore()
  const seen: number[] = []
  store.subscribe("wf", {}, (event) => seen.push(event.seq))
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
  store.subscribe("wf", {}, () => {
    throw new Error("listener failed")
  })
  store.subscribe("wf", {}, (event) => seen.push(event.seq))
  await store.append("wf", [draft("wf")])
  expect(seen).toEqual([1])
  expect(error).toHaveBeenCalledOnce()
  error.mockRestore()
})

it("marks itself as holding simulation data only", () => {
  expect(createMemoryStore().simulation).toBe(true)
})

describe("grant purge", () => {
  it("drops expired tickets, and grants ended more than the retention ago", async () => {
    let clock = Date.parse("2026-06-01T00:00:00.000Z")
    const iso = (ms: number) => new Date(clock + ms).toISOString()
    const store = createMemoryGrantStore({ retainEndedGrantsMs: 24 * 3_600_000, now: () => new Date(clock) })
    const grant = (id: string, expiresIn: number) => ({
      id,
      userId: "u1",
      sessionId: "s1",
      agent: { name: "Agent" },
      scopes: ["*"],
      createdAt: iso(0),
      expiresAt: iso(expiresIn),
      tokenHash: `hash_${id}`,
    })
    await store.createGrant(grant("old", 3_600_000))
    await store.createGrant(grant("revoked", 30 * 24 * 3_600_000))
    await store.revokeGrant("revoked", "u1", iso(0))
    await store.createGrant(grant("current", 30 * 24 * 3_600_000))
    await store.createTicket({ hash: "t1", sessionId: "s1", capability: "a.b", expiresAt: iso(60_000) })

    clock += 2 * 24 * 3_600_000
    await store.createTicket({ hash: "t2", sessionId: "s1", capability: "a.b", expiresAt: iso(60_000) })

    expect(await store.grantByToken("hash_old")).toBeNull()
    expect(await store.grantByToken("hash_revoked")).toBeNull()
    expect(await store.grantByToken("hash_current")).not.toBeNull()
    expect(await store.takeTicket("t1", iso(-120_000))).toBeNull()
    expect(await store.takeTicket("t2", iso(0))).not.toBeNull()
  })

  it("keeps an ended grant within the retention, for history that names it", async () => {
    const clock = Date.parse("2026-06-01T00:00:00.000Z")
    const store = createMemoryGrantStore({ now: () => new Date(clock + 10 * 24 * 3_600_000) })
    await store.createGrant({
      id: "g",
      userId: "u1",
      sessionId: "s1",
      agent: { name: "Agent" },
      scopes: ["*"],
      createdAt: new Date(clock).toISOString(),
      expiresAt: new Date(clock + 3_600_000).toISOString(),
      tokenHash: "hash_g",
    })
    await store.createTicket({
      hash: "t",
      sessionId: "s1",
      capability: "a.b",
      expiresAt: new Date(clock).toISOString(),
    })
    expect(await store.grantByToken("hash_g")).not.toBeNull()
  })
})

describe("snapshots", () => {
  it("restores workflows, checkpoints and idempotency keys from a snapshot", async () => {
    const store = createMemoryStore()
    await store.append("a", [draft("a"), { ...draft("a"), idempotencyKey: "k" }])
    await store.checkpoint("a", { seq: 2, state: { step: 1 } })
    await store.append("b", [draft("b")])

    // Through JSON, as a browser would keep it.
    const restored = createMemoryStore({ initial: JSON.parse(JSON.stringify(store.snapshot())) })
    const all = async (from: typeof store) => {
      const events = []
      for await (const event of from.read("a")) events.push(event)
      return events
    }
    expect(await all(restored)).toEqual(await all(store))
    expect(await restored.latest("a")).toEqual(await store.latest("a"))
    expect((await restored.list()).workflows.map((w) => w.workflowId)).toEqual(["b", "a"])

    const [replayed] = await restored.append("a", [{ ...draft("a"), idempotencyKey: "k" }])
    expect(replayed?.seq).toBe(2)
    const [next] = await restored.append("b", [draft("b")])
    expect(next?.seq).toBe(2)
    expect((await restored.list()).workflows.map((w) => w.workflowId)).toEqual(["b", "a"])
  })

  it("restores grants and tickets from a snapshot", async () => {
    const store = createMemoryGrantStore()
    const grant = {
      id: "grant_1",
      tokenHash: "h1",
      userId: "u1",
      sessionId: "s1",
      binding: "session" as const,
      agent: { name: "Agent" },
      scopes: ["account.*"],
      createdAt: "2026-01-01T00:00:00.000Z",
      expiresAt: "2999-01-01T00:00:00.000Z",
    }
    await store.createGrant(grant)
    await store.createTicket({
      hash: "t1",
      sessionId: "s1",
      capability: "account.rename",
      expiresAt: "2999-01-01T00:00:00.000Z",
    })

    const restored = createMemoryGrantStore({ initial: JSON.parse(JSON.stringify(store.snapshot())) })
    expect(await restored.grantByToken("h1")).toEqual(grant)
    expect(await restored.takeTicket("t1", "2026-01-01T00:00:00.000Z")).toMatchObject({ hash: "t1" })
  })
})
