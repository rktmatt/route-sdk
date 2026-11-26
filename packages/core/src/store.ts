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

/** One workflow, as `ExecutionStore.list` returns it. Holds no event data. */
export interface WorkflowSummary {
  workflowId: string
  /** The seq of its last event. */
  lastSeq: number
  /** When its first event was appended, ISO 8601. */
  createdAt: string
  /** When its last event was appended, ISO 8601. */
  updatedAt: string
}

export interface ListOptions {
  /** At most this many. Defaults to 50, capped at 200. */
  limit?: number
  /** From a previous page's `cursor`. */
  cursor?: string
}

export interface WorkflowPage {
  workflows: WorkflowSummary[]
  /** Set when there are more: pass it back to read the next page. */
  cursor?: string
}

/** `list`'s limit, after the default and the cap. */
export function listLimit(options: ListOptions = {}): number {
  const limit = options.limit ?? 50
  if (!Number.isInteger(limit) || limit < 1)
    throw new RangeError(`list limit must be a positive integer, got ${limit}.`)
  return Math.min(limit, 200)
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
  /**
   * Optional. Workflows with at least one event, most recently updated first. For trusted tooling such as the
   * inspector: it lists every person's workflows. Stores without it still implement contract 1.
   */
  list?(options?: ListOptions): Promise<WorkflowPage>
}

/** Throws unless `store` implements this version of the contract. */
export function assertStoreContract(store: ExecutionStore): void {
  if (store.contract !== STORE_CONTRACT) {
    throw new TypeError(
      `This store implements ExecutionStore contract ${String(store.contract)}, but Route SDK needs ${String(STORE_CONTRACT)}.`,
    )
  }
}
