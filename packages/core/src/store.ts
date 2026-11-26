import type { Audience } from "./define.ts"
import type { ExecutionEvent, PendingEvent, ProjectedEvent } from "./events.ts"

/** Version of the `ExecutionStore` contract. A breaking change to the interface increments it. */
export const STORE_CONTRACT = 1

export interface Checkpoint {
  workflowId: string
  /** The last event the state includes. */
  seq: number
  state: unknown
  at: string
}

export interface ReadOptions {
  audience: Audience
  /** Only events with a greater `seq`. */
  after?: number
}

/**
 * Where workflow events live. A public, versioned contract (docs/design/005): any adapter, hosted or not,
 * implements exactly this and passes `@route-sdk/store-conformance`.
 */
export interface ExecutionStore {
  readonly contract: typeof STORE_CONTRACT
  /**
   * Set by stores that only ever hold fake data, such as `store-memory`. `@route-sdk/test` simulates a user only over
   * such a store. Never set it on a store that holds real people's history.
   */
  readonly simulation?: boolean
  /**
   * Append atomically. Assigns `id`, `at` and gapless `seq` values. An event whose `idempotencyKey` is already
   * in the workflow is not appended again: the existing event is returned in its place.
   */
  append(workflowId: string, events: PendingEvent[]): Promise<ExecutionEvent[]>
  /** Events in `seq` order, projected for the audience. */
  read(workflowId: string, options: ReadOptions): AsyncIterable<ProjectedEvent>
  checkpoint(workflowId: string, checkpoint: { seq: number; state: unknown }): Promise<void>
  /** The checkpoint with the highest `seq`. */
  latest(workflowId: string): Promise<Checkpoint | null>
  /**
   * Each event appended from now on, projected. With `after`, first replays the stored events after it.
   * Returns a function that stops delivery.
   */
  subscribe(workflowId: string, options: ReadOptions, listener: (event: ProjectedEvent) => void): () => void
}

/** Throws unless `store` implements this version of the contract. */
export function assertStoreContract(store: ExecutionStore): void {
  if (store.contract !== STORE_CONTRACT) {
    throw new TypeError(
      `This store implements ExecutionStore contract ${String(store.contract)}, but Route SDK needs ${String(STORE_CONTRACT)}.`,
    )
  }
}
