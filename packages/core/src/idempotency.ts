import type { ActResponse } from "./protocol.ts"

/** Version of the `IdempotencyStore` contract. */
export const IDEMPOTENCY_STORE_CONTRACT = 1

/** A call's response, kept to replay to a retry with the same key. Never holds secret output. */
export interface IdempotencyRecord {
  capability: string
  status: number
  response: ActResponse
}

/** What `claim` found. */
export type IdempotencyClaim =
  /** The caller holds the key now: run the call, then `settle` or `release`. */
  | { state: "claimed" }
  /** Another caller holds it and hasn't settled, within its lease. */
  | { state: "pending"; capability: string }
  /** Settled, and not expired: replay it. */
  | ({ state: "done" } & IdempotencyRecord)

/**
 * Shares idempotency keys between server instances, so a retry that reaches another instance replays the first
 * response instead of running again. Optional: without one, each instance keeps its own keys in memory.
 */
export interface IdempotencyStore {
  readonly idempotencyContract: typeof IDEMPOTENCY_STORE_CONTRACT
  /**
   * Claim `key` for `capability` until `leaseUntil`, unless someone holds it at `now`: a claim whose lease hasn't
   * passed, or a settled record that hasn't expired. Atomic across every instance. A lease that passes without a
   * `settle` frees the key, so a holder that crashed blocks retries only that long.
   */
  claim(key: string, capability: string, at: { now: string; leaseUntil: string }): Promise<IdempotencyClaim>
  /** Keep the claimed key's response until `expiresAt`. */
  settle(key: string, record: IdempotencyRecord, expiresAt: string): Promise<void>
  /** Free a claimed key without a response, so a retry runs again: after a server error. */
  release(key: string): Promise<void>
}

/** Throws unless `store` implements this version of the contract. */
export function assertIdempotencyStoreContract(store: IdempotencyStore): void {
  if (store.idempotencyContract !== IDEMPOTENCY_STORE_CONTRACT) {
    throw new TypeError(
      `This store implements IdempotencyStore contract ${String(store.idempotencyContract)}, but Route SDK needs ${String(IDEMPOTENCY_STORE_CONTRACT)}.`,
    )
  }
}
