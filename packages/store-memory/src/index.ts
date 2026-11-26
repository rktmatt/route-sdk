import {
  listLimit,
  project,
  STORE_CONTRACT,
  type Checkpoint,
  type ExecutionEvent,
  type ExecutionStore,
  type ListOptions,
  type PendingEvent,
  type ProjectedEvent,
  type ReadOptions,
  type WorkflowPage,
} from "@route-sdk/core"

interface Workflow {
  events: ExecutionEvent[]
  byKey: Map<string, ExecutionEvent>
  checkpoints: Checkpoint[]
  listeners: Set<{ options: ReadOptions; listener: (event: ProjectedEvent) => void }>
  /** Order of the last append across all workflows, for `list`. */
  touched: number
}

export interface MemoryStoreOptions {
  /** Clock for `at`. Defaults to the system clock. */
  now?: () => Date
}

export interface MemoryStore extends ExecutionStore {
  readonly simulation: true
  list(options?: ListOptions): Promise<WorkflowPage>
  /** Forget every workflow. Subscriptions stay open. */
  clear(): void
}

/**
 * An `ExecutionStore` that keeps everything in this process's memory. For development and tests: it is lost on
 * restart and not shared between server instances.
 */
export function createMemoryStore(options: MemoryStoreOptions = {}): MemoryStore {
  const now = options.now ?? (() => new Date())
  const workflows = new Map<string, Workflow>()
  let appends = 0

  const workflowOf = (id: string): Workflow => {
    let workflow = workflows.get(id)
    if (!workflow) {
      workflow = { events: [], byKey: new Map(), checkpoints: [], listeners: new Set(), touched: 0 }
      workflows.set(id, workflow)
    }
    return workflow
  }

  const deliver = (
    subscription: { options: ReadOptions; listener: (event: ProjectedEvent) => void },
    event: ExecutionEvent,
  ) => {
    try {
      subscription.listener(project(structuredClone(event), subscription.options.audience))
    } catch (error) {
      console.error("Route SDK store-memory: a subscriber threw.", error)
    }
  }

  return {
    contract: STORE_CONTRACT,
    // Lost on restart and never shared: it can only hold development data.
    simulation: true,

    async append(workflowId, events: PendingEvent[]) {
      for (const pending of events) {
        if (pending.workflowId !== workflowId) {
          throw new TypeError(`Event for workflow "${pending.workflowId}" appended to "${workflowId}".`)
        }
      }
      const workflow = workflowOf(workflowId)
      const result: ExecutionEvent[] = []
      const added: ExecutionEvent[] = []
      for (const pending of events) {
        const existing = pending.idempotencyKey ? workflow.byKey.get(pending.idempotencyKey) : undefined
        if (existing) {
          result.push(structuredClone(existing))
          continue
        }
        const stored: ExecutionEvent = structuredClone({
          ...pending,
          id: crypto.randomUUID(),
          seq: workflow.events.length + 1,
          at: now().toISOString(),
        })
        workflow.events.push(stored)
        if (stored.idempotencyKey) workflow.byKey.set(stored.idempotencyKey, stored)
        added.push(stored)
        result.push(structuredClone(stored))
      }
      if (added.length) workflow.touched = ++appends
      for (const stored of added) {
        for (const subscription of workflow.listeners) deliver(subscription, stored)
      }
      return result
    },

    async *read(workflowId, { audience, after = 0 }) {
      const events = workflows.get(workflowId)?.events ?? []
      for (const stored of events.filter((e) => e.seq > after)) yield project(structuredClone(stored), audience)
    },

    async checkpoint(workflowId, { seq, state }) {
      const workflow = workflowOf(workflowId)
      if (!Number.isInteger(seq) || seq < 0 || seq > workflow.events.length) {
        throw new RangeError(`Checkpoint seq ${seq} is outside 0..${workflow.events.length} for "${workflowId}".`)
      }
      workflow.checkpoints.push({ workflowId, seq, state: structuredClone(state), at: now().toISOString() })
    },

    async latest(workflowId) {
      const checkpoints = workflows.get(workflowId)?.checkpoints ?? []
      let best: Checkpoint | undefined
      for (const checkpoint of checkpoints) if (!best || checkpoint.seq >= best.seq) best = checkpoint
      return best ? structuredClone(best) : null
    },

    subscribe(workflowId, read, listener) {
      const workflow = workflowOf(workflowId)
      const subscription = { options: read, listener }
      if (read.after !== undefined) {
        const after = read.after
        for (const stored of workflow.events.filter((e) => e.seq > after)) deliver(subscription, stored)
      }
      workflow.listeners.add(subscription)
      return () => {
        workflow.listeners.delete(subscription)
      }
    },

    async list(page = {}) {
      const limit = listLimit(page)
      const before = page.cursor === undefined ? Infinity : Number(page.cursor)
      if (Number.isNaN(before)) throw new TypeError(`Unknown list cursor "${page.cursor}".`)
      const listed = [...workflows]
        .filter(([, workflow]) => workflow.events.length && workflow.touched < before)
        .toSorted(([, a], [, b]) => b.touched - a.touched)
      const shown = listed.slice(0, limit)
      const last = shown.at(-1)?.[1]
      return {
        workflows: shown.map(([workflowId, { events }]) => ({
          workflowId,
          lastSeq: events.length,
          createdAt: events[0]?.at ?? "",
          updatedAt: events.at(-1)?.at ?? "",
        })),
        ...(listed.length > limit && last ? { cursor: String(last.touched) } : {}),
      }
    },

    clear() {
      for (const workflow of workflows.values()) {
        workflow.events = []
        workflow.byKey.clear()
        workflow.checkpoints = []
      }
    },
  }
}

export { createMemoryGrantStore, type MemoryGrantStore } from "./grants.ts"
