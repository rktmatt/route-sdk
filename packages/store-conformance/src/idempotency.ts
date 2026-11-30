import { IDEMPOTENCY_STORE_CONTRACT, type IdempotencyStore } from "@route-sdk/core"
import { describe, expect, it } from "vitest"

export interface IdempotencyConformanceOptions {
  /** A store with no data. Called once per test. */
  create: () => IdempotencyStore | Promise<IdempotencyStore>
  /** Releases the store after each test. */
  dispose?: (store: IdempotencyStore) => void | Promise<void>
}

// Now, to the second: stores may purge what expired by the times they're given.
const T0 = Math.floor(Date.now() / 1000) * 1000
const at = (ms: number) => new Date(T0 + ms).toISOString()
const lease = (from: number, ms = 60_000) => ({ now: at(from), leaseUntil: at(from + ms) })
const record = {
  capability: "account.rename",
  status: 200,
  response: { status: "ok" as const, output: { name: "Ada" } },
}

/** The `IdempotencyStore` contract as tests. Call it at the top level of a Vitest test file. */
export function runIdempotencyStoreConformance(name: string, options: IdempotencyConformanceOptions): void {
  let counter = 0
  const unique = () => `key_${Date.now().toString(36)}_${++counter}`

  async function withStore(run: (store: IdempotencyStore) => Promise<void>): Promise<void> {
    const store = await options.create()
    try {
      await run(store)
    } finally {
      await options.dispose?.(store)
    }
  }

  describe(`IdempotencyStore conformance: ${name}`, () => {
    it("implements this contract version", () =>
      withStore(async (store) => {
        expect(store.idempotencyContract).toBe(IDEMPOTENCY_STORE_CONTRACT)
      }))

    it("gives a free key to one caller, and tells the others it is pending", () =>
      withStore(async (store) => {
        const key = unique()
        expect(await store.claim(key, "account.rename", lease(0))).toEqual({ state: "claimed" })
        expect(await store.claim(key, "account.rename", lease(1000))).toEqual({
          state: "pending",
          capability: "account.rename",
        })
        expect(await store.claim(unique(), "account.rename", lease(1000))).toEqual({ state: "claimed" })
      }))

    it("gives a key to only one of several concurrent callers", () =>
      withStore(async (store) => {
        const key = unique()
        const claims = await Promise.all(Array.from({ length: 5 }, () => store.claim(key, "a.b", lease(0))))
        expect(claims.filter((claim) => claim.state === "claimed")).toHaveLength(1)
      }))

    it("replays a settled response until it expires", () =>
      withStore(async (store) => {
        const key = unique()
        await store.claim(key, record.capability, lease(0))
        await store.settle(key, record, at(10_000))
        expect(await store.claim(key, record.capability, lease(5000))).toEqual({ state: "done", ...record })
        expect(await store.claim(key, record.capability, lease(10_000))).toEqual({ state: "claimed" })
      }))

    it("frees a released key, and one whose lease passed", () =>
      withStore(async (store) => {
        const released = unique()
        await store.claim(released, "a.b", lease(0))
        await store.release(released)
        expect(await store.claim(released, "a.b", lease(1000))).toEqual({ state: "claimed" })

        const abandoned = unique()
        await store.claim(abandoned, "a.b", lease(0, 1000))
        expect((await store.claim(abandoned, "a.b", lease(500))).state).toBe("pending")
        expect(await store.claim(abandoned, "a.b", lease(1000))).toEqual({ state: "claimed" })
      }))

    it("never releases a settled response", () =>
      withStore(async (store) => {
        const key = unique()
        await store.claim(key, record.capability, lease(0))
        await store.settle(key, record, at(10_000))
        await store.release(key)
        expect((await store.claim(key, record.capability, lease(1000))).state).toBe("done")
      }))
  })
}
