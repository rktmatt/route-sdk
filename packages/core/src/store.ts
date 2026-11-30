import type { Audience } from "./define.ts"
import { project, type ExecutionEvent, type PendingEvent, type ProjectedEvent } from "./events.ts"

/**
 * Version of the `ExecutionStore` contract. A breaking change to the interface increments it.
 * 2: stores return raw events, and Route SDK projects them (review 7.1).
 */
export const STORE_CONTRACT = 2

export interface Checkpoint {
  workflowId: string
  /** The last event the state includes. */
  seq: number
  state: unknown
  at: string
}

export interface ReadOptions {
  /** Only events with a greater `seq`. */
  after?: number
}

/** Reading for one audience: what `readProjected` and `subscribeProjected` take. */
export interface ProjectedReadOptions extends ReadOptions {
  audience: Audience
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
  /**
   * Events in `seq` order, as stored, with their policy. Never hand them to a reader: Route SDK projects them for
   * each audience (`readProjected`), so an adapter can't leak by forgetting to.
   */
  read(workflowId: string, options?: ReadOptions): AsyncIterable<ExecutionEvent>
  checkpoint(workflowId: string, checkpoint: { seq: number; state: unknown }): Promise<void>
  /** The checkpoint with the highest `seq`. */
  latest(workflowId: string): Promise<Checkpoint | null>
  /**
   * Each event appended from now on, as stored. With `after`, first replays the stored events after it.
   * `onError` hears a failure that ends delivery, such as a subscription that could not start: the caller can
   * then stop waiting. Returns a function that stops delivery.
   */
  subscribe(
    workflowId: string,
    options: ReadOptions,
    listener: (event: ExecutionEvent) => void,
    onError?: (error: unknown) => void,
  ): () => void
  /**
   * Optional. Runs `run` while holding the workflow's lock, across every server instance that shares the store, so
   * two resumes never run the same step. The lock must end with its holder, even one that crashes. Without it,
   * Route SDK locks within its own process only.
   */
  exclusive?<T>(workflowId: string, run: () => Promise<T>): Promise<T>
  /**
   * Optional. Workflows with at least one event, most recently updated first. For trusted tooling such as the
   * inspector: it lists every person's workflows.
   */
  list?(options?: ListOptions): Promise<WorkflowPage>
}

/** Throws unless `store` implements this version of the contract. */
export function assertStoreContract(store: ExecutionStore): void {
  if (store.contract !== STORE_CONTRACT) {
    const upgrade =
      store.contract === 1
        ? " Contract 2 returns raw events from read and subscribe, without projecting them: Route SDK projects them."
        : ""
    throw new TypeError(
      `This store implements ExecutionStore contract ${String(store.contract)}, but Route SDK needs ${String(STORE_CONTRACT)}.${upgrade}`,
    )
  }
}

/** A workflow's events, projected for `audience`. The one place stored events become what a reader sees. */
export async function* readProjected(
  store: ExecutionStore,
  workflowId: string,
  { audience, ...options }: ProjectedReadOptions,
): AsyncIterable<ProjectedEvent> {
  for await (const event of store.read(workflowId, options)) yield project(event, audience)
}

/** `store.subscribe`, projected for `audience`. */
export function subscribeProjected(
  store: ExecutionStore,
  workflowId: string,
  { audience, ...options }: ProjectedReadOptions,
  listener: (event: ProjectedEvent) => void,
  onError?: (error: unknown) => void,
): () => void {
  return store.subscribe(workflowId, options, (event) => listener(project(event, audience)), onError)
}
