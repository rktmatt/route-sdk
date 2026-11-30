import { IDEMPOTENCY_STORE_CONTRACT, type IdempotencyRecord, type IdempotencyStore } from "@route-sdk/core"

/**
 * An `IdempotencyStore` in this process's memory, for tests and development. It shares nothing between instances:
 * the server's default cache does the same job without it.
 */
export function createMemoryIdempotencyStore(): IdempotencyStore {
  const keys = new Map<
    string,
    { capability: string; leaseUntil: number; record?: IdempotencyRecord; expiresAt?: number }
  >()
  return {
    idempotencyContract: IDEMPOTENCY_STORE_CONTRACT,

    async claim(key, capability, { now, leaseUntil }) {
      const at = Date.parse(now)
      for (const [other, entry] of keys) {
        if (entry.record ? (entry.expiresAt ?? 0) <= at : entry.leaseUntil <= at) keys.delete(other)
      }
      const held = keys.get(key)
      if (held?.record) return { state: "done", ...structuredClone(held.record) }
      if (held) return { state: "pending", capability: held.capability }
      keys.set(key, { capability, leaseUntil: Date.parse(leaseUntil) })
      return { state: "claimed" }
    },

    async settle(key, record, expiresAt) {
      const held = keys.get(key)
      if (held) Object.assign(held, { record: structuredClone(record), expiresAt: Date.parse(expiresAt) })
    },

    async release(key) {
      if (!keys.get(key)?.record) keys.delete(key)
    },
  }
}
