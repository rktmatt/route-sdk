import {
  createEvent,
  defineAction,
  STORE_CONTRACT,
  type ExecutionEventType,
  type ExecutionStore,
  type ExecutionEvent,
  type PendingEvent,
} from "@route-sdk/core"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"

export { runIdempotencyStoreConformance, type IdempotencyConformanceOptions } from "./idempotency.ts"
export { runGrantStoreConformance, type GrantConformanceOptions } from "./grants.ts"

const profile = defineAction({
  id: "conformance.update-profile",
  description: "Conformance fixture.",
  input: z.object({ name: z.string(), pin: z.string() }),
  fields: { name: { visibility: { agent: "summary" } }, pin: { secret: true } },
  owner: "shared",
  permission: () => true,
  handler: () => null,
})

function event(
  workflowId: string,
  overrides: { type?: ExecutionEventType; idempotencyKey?: string; name?: string } = {},
): PendingEvent {
  return createEvent({
    workflowId,
    type: overrides.type ?? "action.completed",
    actor: { kind: "user", id: "u1" },
    capability: profile,
    data: { input: { name: overrides.name ?? "Ada", pin: "1234" }, output: { saved: true } },
    ...(overrides.idempotencyKey ? { idempotencyKey: overrides.idempotencyKey } : {}),
  })
}

const createToken = defineAction({
  id: "conformance.create-token",
  description: "Conformance fixture with a secret output.",
  input: z.object({ label: z.string() }),
  outputPolicy: { secret: ["token"] },
  owner: "shared",
  permission: () => true,
  handler: () => null,
})

async function collect(iterable: AsyncIterable<ExecutionEvent>): Promise<ExecutionEvent[]> {
  const events: ExecutionEvent[] = []
  for await (const item of iterable) events.push(item)
  return events
}

export interface ConformanceOptions {
  /** A store with no data. Called once per test. */
  create: () => ExecutionStore | Promise<ExecutionStore>
  /** Releases the store after each test. */
  dispose?: (store: ExecutionStore) => void | Promise<void>
}

/**
 * The `ExecutionStore` contract as tests (docs/design/005). Call it at the top level of a Vitest test file:
 *
 * ```ts
 * runStoreConformance("my-store", { create: () => createMyStore() })
 * ```
 */
export function runStoreConformance(name: string, options: ConformanceOptions): void {
  let counter = 0
  /** A fresh workflow id per use, so stores that keep data between tests still pass. */
  const workflow = () => `wf_conformance_${Date.now().toString(36)}_${++counter}`

  async function withStore(run: (store: ExecutionStore) => Promise<void>): Promise<void> {
    const store = await options.create()
    try {
      await run(store)
    } finally {
      await options.dispose?.(store)
    }
  }

  describe(`ExecutionStore conformance: ${name}`, () => {
    it("implements this contract version", () =>
      withStore(async (store) => {
        expect(store.contract).toBe(STORE_CONTRACT)
      }))

    describe("append", () => {
      it("assigns ids, times and gapless seq values across batches", () =>
        withStore(async (store) => {
          const id = workflow()
          const first = await store.append(id, [event(id), event(id)])
          const second = await store.append(id, [event(id)])

          expect([...first, ...second].map((e) => e.seq)).toEqual([1, 2, 3])
          expect(new Set([...first, ...second].map((e) => e.id)).size).toBe(3)
          for (const stored of [...first, ...second]) {
            expect(stored.workflowId).toBe(id)
            expect(new Date(stored.at).toISOString()).toBe(stored.at)
          }
        }))

      it("returns an empty list for an empty batch", () =>
        withStore(async (store) => {
          expect(await store.append(workflow(), [])).toEqual([])
        }))

      it("keeps workflows apart", () =>
        withStore(async (store) => {
          const a = workflow()
          const b = workflow()
          await store.append(a, [event(a), event(a)])
          const [onlyB] = await store.append(b, [event(b)])
          expect(onlyB?.seq).toBe(1)
          expect(await collect(store.read(b))).toHaveLength(1)
        }))

      it("rejects a batch holding another workflow's event, and stores none of it", () =>
        withStore(async (store) => {
          const id = workflow()
          await expect(store.append(id, [event(id), event(workflow())])).rejects.toThrow(/workflow/i)
          expect(await collect(store.read(id))).toEqual([])
        }))

      it("does not append an idempotency key twice, in later batches or the same one", () =>
        withStore(async (store) => {
          const id = workflow()
          const [original] = await store.append(id, [event(id, { idempotencyKey: "k1" })])
          const again = await store.append(id, [
            event(id, { idempotencyKey: "k1", name: "Other" }),
            event(id, { idempotencyKey: "k2" }),
            event(id, { idempotencyKey: "k2" }),
          ])

          expect(again.map((e) => e.seq)).toEqual([1, 2, 2])
          expect(again[0]).toEqual(original)
          expect(await collect(store.read(id))).toHaveLength(2)
        }))

      it("scopes idempotency keys to their workflow", () =>
        withStore(async (store) => {
          const a = workflow()
          const b = workflow()
          await store.append(a, [event(a, { idempotencyKey: "k" })])
          const [inB] = await store.append(b, [event(b, { idempotencyKey: "k" })])
          expect(inB?.workflowId).toBe(b)
        }))

      it("doesn't let callers change stored events through the objects it returns", () =>
        withStore(async (store) => {
          const id = workflow()
          const [stored] = await store.append(id, [event(id)])
          if (stored?.data?.input) stored.data.input.name = "tampered"
          const [read] = await collect(store.read(id))
          expect(read?.data?.input?.name).toBe("Ada")
        }))
    })

    describe("read", () => {
      it("yields events in seq order, after a given seq", () =>
        withStore(async (store) => {
          const id = workflow()
          await store.append(id, [event(id), event(id), event(id)])
          expect((await collect(store.read(id))).map((e) => e.seq)).toEqual([1, 2, 3])
          expect((await collect(store.read(id, { after: 1 }))).map((e) => e.seq)).toEqual([2, 3])
        }))

      it("yields nothing for an unknown workflow", () =>
        withStore(async (store) => {
          expect(await collect(store.read(workflow()))).toEqual([])
        }))

      it("returns events as appended, with their policy, for Route SDK to project", () =>
        withStore(async (store) => {
          const id = workflow()
          const [appended] = await store.append(id, [event(id)])
          const [read] = await collect(store.read(id))

          expect(read).toEqual(appended)
          expect(read?.data?.input).toEqual({ name: "Ada" })
          expect(read?.redacted).toEqual(["pin"])
          expect(read?.policy).toEqual({ input: { name: "summary" }, inputDefault: "status", output: "full" })
          expect(JSON.stringify(read)).not.toContain("1234")
        }))

      it("keeps what was redacted from an output, and never the secret", () =>
        withStore(async (store) => {
          const id = workflow()
          const pending = createEvent({
            workflowId: id,
            type: "action.completed",
            actor: { kind: "user", id: "u1" },
            capability: createToken,
            data: { input: { label: "ci" }, output: { id: "tok_1", token: "tk-9f2c" } },
          })
          await store.append(id, [pending])
          const [asUser] = await collect(store.read(id))
          expect(asUser?.data?.output).toEqual({ id: "tok_1" })
          expect(asUser?.redactedOutput).toEqual(["token"])
          expect(JSON.stringify(asUser)).not.toContain("tk-9f2c")
        }))
    })

    describe("checkpoints", () => {
      it("returns null before the first checkpoint", () =>
        withStore(async (store) => {
          expect(await store.latest(workflow())).toBeNull()
        }))

      it("resumes from the latest checkpoint plus the events after it", () =>
        withStore(async (store) => {
          const id = workflow()
          await store.append(id, [event(id), event(id)])
          await store.checkpoint(id, { seq: 1, state: { step: "one" } })
          await store.checkpoint(id, { seq: 2, state: { step: "two" } })
          await store.append(id, [event(id, { type: "workflow.completed" })])

          const latest = await store.latest(id)
          expect(latest).toMatchObject({ workflowId: id, seq: 2, state: { step: "two" } })
          expect(new Date(latest?.at ?? "").toISOString()).toBe(latest?.at)

          const rest = await collect(store.read(id, { after: latest?.seq ?? 0 }))
          expect(rest.map((e) => [e.seq, e.type])).toEqual([[3, "workflow.completed"]])
        }))

      it("keeps the highest seq as latest, even when written out of order", () =>
        withStore(async (store) => {
          const id = workflow()
          await store.append(id, [event(id), event(id)])
          await store.checkpoint(id, { seq: 2, state: "late" })
          await store.checkpoint(id, { seq: 1, state: "early" })
          expect((await store.latest(id))?.state).toBe("late")
        }))

      it("rejects a checkpoint past the last event", () =>
        withStore(async (store) => {
          const id = workflow()
          await store.append(id, [event(id)])
          await expect(store.checkpoint(id, { seq: 5, state: null })).rejects.toThrow(/seq/i)
        }))
    })

    describe("subscribe", () => {
      it("delivers new events in order, as stored, and stops on unsubscribe", () =>
        withStore(async (store) => {
          const id = workflow()
          const received: ExecutionEvent[] = []
          const stop = store.subscribe(id, {}, (e) => received.push(e))

          await store.append(id, [event(id), event(id)])
          await vi.waitFor(() => expect(received.map((e) => e.seq)).toEqual([1, 2]))
          expect(received[0]?.data?.input).toEqual({ name: "Ada" })
          expect(received[0]?.policy.input).toEqual({ name: "summary" })

          stop()
          await store.append(id, [event(id)])
          await new Promise((resolve) => setTimeout(resolve, 20))
          expect(received).toHaveLength(2)
        }))

      it("replays the events after `after`, then continues live, with no gap or repeat", () =>
        withStore(async (store) => {
          const id = workflow()
          await store.append(id, [event(id), event(id), event(id)])
          const received: number[] = []
          const stop = store.subscribe(id, { after: 1 }, (e) => received.push(e.seq))
          await store.append(id, [event(id)])

          await vi.waitFor(() => expect(received).toEqual([2, 3, 4]))
          stop()
        }))

      it("does not deliver other workflows' events", () =>
        withStore(async (store) => {
          const id = workflow()
          const other = workflow()
          const received: ExecutionEvent[] = []
          const stop = store.subscribe(id, {}, (e) => received.push(e))
          await store.append(other, [event(other)])
          await store.append(id, [event(id)])

          await vi.waitFor(() => expect(received).toHaveLength(1))
          expect(received[0]?.workflowId).toBe(id)
          stop()
        }))

      it("does not deliver an idempotent repeat", () =>
        withStore(async (store) => {
          const id = workflow()
          const received: number[] = []
          const stop = store.subscribe(id, {}, (e) => received.push(e.seq))
          await store.append(id, [event(id, { idempotencyKey: "k" })])
          await store.append(id, [event(id, { idempotencyKey: "k" }), event(id)])

          await vi.waitFor(() => expect(received).toEqual([1, 2]))
          stop()
        }))
    })

    describe("exclusive (optional)", () => {
      it("runs one holder at a time per workflow, and frees the lock when a run throws", () =>
        withStore(async (store) => {
          const lock = store.exclusive?.bind(store)
          if (!lock) return
          const id = workflow()
          const log: string[] = []
          const hold = (holder: string, ms: number, fail = false) =>
            lock(id, async () => {
              log.push(`${holder}:in`)
              await new Promise((resolve) => setTimeout(resolve, ms))
              log.push(`${holder}:out`)
              if (fail) throw new Error(holder)
              return holder
            })
          const results = await Promise.allSettled([hold("a", 40, true), hold("b", 5)])
          expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled"])
          // Whichever ran first, the other started only after it ended.
          expect([log.slice(0, 2), log.slice(2)].every(([i, o]) => i?.split(":")[0] === o?.split(":")[0])).toBe(true)
        }))

      it("doesn't make other workflows wait", () =>
        withStore(async (store) => {
          if (!store.exclusive) return
          let release: (() => void) | undefined
          const blocked = store.exclusive(workflow(), () => new Promise<void>((resolve) => (release = resolve)))
          await vi.waitFor(() => expect(release).toBeDefined())
          await expect(store.exclusive(workflow(), async () => "free")).resolves.toBe("free")
          release?.()
          await blocked
        }))
    })

    describe("list (optional)", () => {
      /** Our workflows' summaries, in the store's order. Stores that keep data between tests list others too. */
      const ours = async (store: ExecutionStore, ids: string[]) =>
        (await store.list?.({ limit: 200 }))?.workflows.filter((w) => ids.includes(w.workflowId)) ?? []

      it("lists workflows with events, most recently updated first", () =>
        withStore(async (store) => {
          if (!store.list) return
          const [a, b, empty] = [workflow(), workflow(), workflow()]
          await store.append(a, [event(a)])
          await store.append(b, [event(b), event(b)])
          await store.append(a, [event(a)])
          // Neither a subscription nor a checkpoint at 0 makes a workflow listed.
          const stop = store.subscribe(empty, {}, () => {})
          await store.checkpoint(empty, { seq: 0, state: null })
          stop()

          const listed = await ours(store, [a, b, empty])
          expect(listed.map((w) => [w.workflowId, w.lastSeq])).toEqual([
            [a, 2],
            [b, 2],
          ])
          for (const summary of listed) {
            expect(Date.parse(summary.createdAt)).toBeLessThanOrEqual(Date.parse(summary.updatedAt))
            expect(Object.keys(summary).toSorted()).toEqual(["createdAt", "lastSeq", "updatedAt", "workflowId"])
          }
        }))

      it("pages with a cursor, without repeats or gaps", () =>
        withStore(async (store) => {
          if (!store.list) return
          const ids = [workflow(), workflow(), workflow()]
          for (const id of ids) await store.append(id, [event(id)])

          // Ours are the newest, so they come first.
          const first = await store.list({ limit: 2 })
          expect(first.workflows.map((w) => w.workflowId)).toEqual([ids[2], ids[1]])
          expect(first.cursor).toEqual(expect.any(String))
          const second = await store.list({ limit: 2, ...(first.cursor ? { cursor: first.cursor } : {}) })
          expect(second.workflows[0]?.workflowId).toBe(ids[0])
        }))

      it("has no cursor on the last page, and rejects a bad limit", () =>
        withStore(async (store) => {
          if (!store.list) return
          const id = workflow()
          await store.append(id, [event(id)])
          const all = await store.list({ limit: 200 })
          expect(all.workflows.length === 200 || all.cursor === undefined).toBe(true)
          await expect(store.list({ limit: 0 })).rejects.toThrow(RangeError)
        }))
    })
  })
}
