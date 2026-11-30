import {
  assertIdempotencyStoreContract,
  hasSecretOutput,
  withoutSecretOutput,
  type ActResponse,
  type Capability,
  type IdempotencyStore,
} from "@route-sdk/core"

export interface IdempotencyOptions {
  /** How long a response is replayed. Defaults to 24 hours. */
  ttlMs?: number
  /** At most this many keys in memory, per instance. Defaults to 10,000. Without `store` only. */
  maxEntries?: number
  /** Shares keys between instances. Without it, each instance keeps its own. */
  store?: IdempotencyStore
  /** How long a claim waits for its call before another caller may run it. Defaults to 1 minute. With `store` only. */
  leaseMs?: number
}

type Result = [number, ActResponse]
type Run = (
  key: string,
  capability: Capability,
  fn: () => Promise<Result>,
) => Promise<Result | "conflict" | "in_progress">

/** What is kept to replay: a replay never carries secret output, which only the first caller sees. */
function replayable(capability: Capability, [status, body]: Result): Result {
  return hasSecretOutput(capability) && body.status === "ok"
    ? [status, { ...body, output: withoutSecretOutput(capability, body.output) ?? null }]
    : [status, body]
}

export function createIdempotency(options: IdempotencyOptions = {}): { run: Run } {
  const ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000
  return options.store
    ? shared(options.store, ttlMs, options.leaseMs ?? 60_000)
    : inMemory(ttlMs, options.maxEntries ?? 10_000)
}

/** Keys in this instance's memory. Concurrent calls with one key share the first one's run. */
function inMemory(ttlMs: number, maxEntries: number): { run: Run } {
  const entries = new Map<string, { capability: string; expires: number; response: Promise<Result> }>()
  return {
    run(key, capability, fn) {
      const now = Date.now()
      const hit = entries.get(key)
      if (hit && hit.expires > now) return hit.capability === capability.id ? hit.response : Promise.resolve("conflict")

      const response = fn()
      entries.set(key, {
        capability: capability.id,
        expires: now + ttlMs,
        response: response.then((result) => replayable(capability, result)),
      })
      // Never keep server errors, so the caller can retry with the same key.
      void response.then(
        ([status]) => {
          if (status >= 500) entries.delete(key)
        },
        () => entries.delete(key),
      )
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
      return response
    },
  }
}

/** Keys in a store every instance shares (review 7.4). */
function shared(store: IdempotencyStore, ttlMs: number, leaseMs: number): { run: Run } {
  assertIdempotencyStoreContract(store)
  // Calls in flight here: a concurrent one with the same key shares the run instead of being told to wait.
  const local = new Map<string, { capability: string; run: Promise<Result | "conflict" | "in_progress"> }>()
  const iso = (ms: number) => new Date(ms).toISOString()

  async function claimAndRun(key: string, capability: Capability, fn: () => Promise<Result>) {
    const now = Date.now()
    const claim = await store.claim(key, capability.id, { now: iso(now), leaseUntil: iso(now + leaseMs) })
    if (claim.state === "done") {
      return claim.capability === capability.id ? ([claim.status, claim.response] satisfies Result) : "conflict"
    }
    if (claim.state === "pending") return claim.capability === capability.id ? "in_progress" : "conflict"

    let result: Result
    try {
      result = await fn()
    } catch (error) {
      await store.release(key).catch(() => {})
      throw error
    }
    try {
      // Never keep server errors, so the caller can retry with the same key.
      if (result[0] >= 500) await store.release(key)
      else {
        const [status, response] = replayable(capability, result)
        await store.settle(key, { capability: capability.id, status, response }, iso(Date.now() + ttlMs))
      }
    } catch (error) {
      // The call ran: answer it. A retry may run it again once the lease passes.
      console.error("Route SDK: could not keep an idempotency key's response.", error)
    }
    return result
  }

  return {
    run(key, capability, fn) {
      const inFlight = local.get(key)
      if (inFlight) return inFlight.capability === capability.id ? inFlight.run : Promise.resolve("conflict")
      const run = claimAndRun(key, capability, fn)
      // Those sharing the run get what a replay would: secret output goes to the first caller only.
      const sharing = run.then((result) => (typeof result === "string" ? result : replayable(capability, result)))
      local.set(key, { capability: capability.id, run: sharing })
      void sharing.then(
        () => local.delete(key),
        () => local.delete(key),
      )
      return run
    },
  }
}
