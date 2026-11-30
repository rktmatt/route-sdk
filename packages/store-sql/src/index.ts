import {
  listLimit,
  STORE_CONTRACT,
  type Checkpoint,
  type EventData,
  type ExecutionEvent,
  type ExecutionStore,
  type PendingEvent,
  type ReadOptions,
  type WorkflowPage,
} from "@route-sdk/core"
import type postgres from "postgres"
import type { Sql } from "postgres"
import { migrate, tablesFor } from "./migrations.ts"

export { createPostgresEventBus, type PostgresEventBus, type PostgresEventBusOptions } from "./bus.ts"
export { createPostgresIdempotencyStore, type PostgresIdempotencyStoreOptions } from "./idempotency.ts"
export { createPostgresGrantStore, type PostgresGrantStoreOptions } from "./grants.ts"
export { migrate, SCHEMA_VERSION } from "./migrations.ts"

export interface PostgresStoreOptions {
  /** Prefix of the store's table names and `NOTIFY` channel. Defaults to `route_sdk_`. */
  prefix?: string
  /**
   * Run `migrate()` before the first query. Defaults to true. Turn it off when migrations run as a deploy step,
   * or the app's database user may not create tables.
   */
  migrate?: boolean
}

export interface PostgresStore extends ExecutionStore {
  list: NonNullable<ExecutionStore["list"]>
  /**
   * Holds a Postgres advisory lock on a reserved connection while `run` runs, so two server instances never resume
   * one workflow at once. A holder that crashes drops its connection, and Postgres frees the lock.
   */
  exclusive: NonNullable<ExecutionStore["exclusive"]>
  /** Stop listening for notifications and drop every subscription. Doesn't end `sql`: the app owns it. */
  close(): Promise<void>
}

interface EventRow {
  workflow_id: string
  seq: number
  id: string
  at: Date
  type: ExecutionEvent["type"]
  actor: ExecutionEvent["actor"]
  capability: string | null
  data: EventData | null
  redacted: string[] | null
  redacted_output: true | string[] | null
  idempotency_key: string | null
  policy: ExecutionEvent["policy"]
}

function fromRow(row: EventRow): ExecutionEvent {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    seq: row.seq,
    at: row.at.toISOString(),
    actor: row.actor,
    type: row.type,
    ...(row.capability === null ? {} : { capability: row.capability }),
    ...(row.data === null ? {} : { data: row.data }),
    ...(row.redacted === null ? {} : { redacted: row.redacted }),
    ...(row.redacted_output === null ? {} : { redactedOutput: row.redacted_output }),
    ...(row.idempotency_key === null ? {} : { idempotencyKey: row.idempotency_key }),
    policy: row.policy,
  }
}

interface Subscription {
  /** The last seq delivered, or undefined until the subscription knows where to start. */
  cursor: number | undefined
  listener: (event: ExecutionEvent) => void
}

interface Followed {
  subscriptions: Set<Subscription>
  /** Fetches run one after the other, so each subscription sees events once and in order. */
  pump: Promise<void>
  /** Set while a fetch is queued: further notifications fold into it. */
  queued: boolean
}

/**
 * An `ExecutionStore` on Postgres, through postgres.js. Events, checkpoints and the workflow list live in three
 * tables; `subscribe` uses `LISTEN`/`NOTIFY`, so it sees appends made by every server instance.
 *
 * ```ts
 * import postgres from "postgres"
 * const store = createPostgresStore(postgres(process.env.DATABASE_URL))
 * ```
 */
export function createPostgresStore(sql: Sql, options: PostgresStoreOptions = {}): PostgresStore {
  const prefix = options.prefix ?? "route_sdk_"
  const tables = tablesFor(prefix)
  let migrated: Promise<void> | undefined
  const ready = () => {
    if (options.migrate === false) return Promise.resolve()
    migrated ??= migrate(sql, { prefix })
    return migrated
  }

  const followed = new Map<string, Followed>()
  /** Subscriptions still reading where to start. Appends from this store wait for them, so none miss an event. */
  const starting = new Map<string, Set<Promise<void>>>()
  let listening: ReturnType<Sql["listen"]> | undefined
  let closed = false

  const json = (value: unknown) => sql.json(value as postgres.JSONValue)

  const deliver = (subscription: Subscription, event: ExecutionEvent) => {
    try {
      subscription.listener(structuredClone(event))
    } catch (error) {
      console.error("Route SDK store-sql: a subscriber threw.", error)
    }
  }

  /** Read and deliver what each subscription of the workflow hasn't seen yet. */
  const fetchFor = (workflowId: string) => {
    const entry = followed.get(workflowId)
    if (!entry || entry.queued) return
    entry.queued = true
    entry.pump = entry.pump.then(async () => {
      entry.queued = false
      const cursors = [...entry.subscriptions].map((s) => s.cursor).filter((c) => c !== undefined)
      if (!cursors.length) return
      const after = Math.min(...cursors)
      try {
        const rows = await sql<EventRow[]>`
          select * from ${sql(tables.events)} where workflow_id = ${workflowId} and seq > ${after} order by seq`
        for (const row of rows) {
          const event = fromRow(row)
          for (const subscription of entry.subscriptions) {
            if (subscription.cursor === undefined || event.seq <= subscription.cursor) continue
            subscription.cursor = event.seq
            deliver(subscription, event)
          }
        }
      } catch (error) {
        if (!closed) console.error(`Route SDK store-sql: could not read new events of "${workflowId}".`, error)
      }
    })
  }

  const listen = () => {
    if (!listening) {
      const request = sql.listen(
        tables.channel,
        (payload) => fetchFor(payload),
        // Runs on every (re)connect: catch up on what was appended while the connection was down.
        () => {
          for (const workflowId of followed.keys()) fetchFor(workflowId)
        },
      )
      listening = request
      // A failed start isn't kept: the next subscription tries again.
      request.catch(() => {
        if (listening === request) listening = undefined
      })
    }
    return listening
  }

  return {
    contract: STORE_CONTRACT,

    async append(workflowId, events: PendingEvent[]) {
      for (const pending of events) {
        if (pending.workflowId !== workflowId) {
          throw new TypeError(`Event for workflow "${pending.workflowId}" appended to "${workflowId}".`)
        }
      }
      if (!events.length) return []
      await ready()
      const subscribing = starting.get(workflowId)
      if (subscribing) await Promise.all(subscribing)

      return sql.begin(async (tx) => {
        // Locks the workflow's row until commit: concurrent appends take turns, so seq stays gapless.
        const [workflow] = await tx<{ last_seq: number }[]>`
          insert into ${tx(tables.workflows)} (id) values (${workflowId})
          on conflict (id) do update set id = excluded.id
          returning last_seq`
        let seq = workflow?.last_seq ?? 0

        const keys = events.flatMap((e) => (e.idempotencyKey ? [e.idempotencyKey] : []))
        const byKey = new Map<string, ExecutionEvent>()
        if (keys.length) {
          const existing = await tx<EventRow[]>`
            select * from ${tx(tables.events)} where workflow_id = ${workflowId} and idempotency_key in ${tx(keys)}`
          for (const row of existing) if (row.idempotency_key) byKey.set(row.idempotency_key, fromRow(row))
        }

        const result: ExecutionEvent[] = []
        for (const pending of events) {
          const existing = pending.idempotencyKey ? byKey.get(pending.idempotencyKey) : undefined
          if (existing) {
            result.push(structuredClone(existing))
            continue
          }
          seq++
          const [row] = await tx<EventRow[]>`
            insert into ${tx(tables.events)}
              (workflow_id, seq, id, at, type, actor, capability, data, redacted, redacted_output, idempotency_key, policy)
            values (
              ${workflowId}, ${seq}, ${crypto.randomUUID()}, now(), ${pending.type}, ${json(pending.actor)},
              ${pending.capability ?? null}, ${pending.data === undefined ? null : json(pending.data)},
              ${pending.redacted ?? null},
              ${pending.redactedOutput === undefined ? null : json(pending.redactedOutput)}, ${pending.idempotencyKey ?? null}, ${json(pending.policy)}
            )
            returning *`
          if (!row) throw new Error(`store-sql: inserting event ${seq} of "${workflowId}" returned no row.`)
          const stored = fromRow(row)
          if (stored.idempotencyKey) byKey.set(stored.idempotencyKey, stored)
          result.push(stored)
        }

        if (seq !== (workflow?.last_seq ?? 0)) {
          await tx`update ${tx(tables.workflows)} set last_seq = ${seq}, updated_at = now() where id = ${workflowId}`
          // Delivered on commit, to every listening instance.
          await tx`select pg_notify(${tables.channel}, ${workflowId})`
        }
        return result
      })
    },

    async *read(workflowId, { after = 0 }: ReadOptions = {}) {
      await ready()
      const rows = await sql<EventRow[]>`
        select * from ${sql(tables.events)} where workflow_id = ${workflowId} and seq > ${after} order by seq`
      for (const row of rows) yield fromRow(row)
    },

    async checkpoint(workflowId, { seq, state }) {
      await ready()
      const [workflow] = await sql<{ last_seq: number }[]>`
        select last_seq from ${sql(tables.workflows)} where id = ${workflowId}`
      const last = workflow?.last_seq ?? 0
      if (!Number.isInteger(seq) || seq < 0 || seq > last) {
        throw new RangeError(`Checkpoint seq ${seq} is outside 0..${last} for "${workflowId}".`)
      }
      if (!workflow) {
        await sql`insert into ${sql(tables.workflows)} (id) values (${workflowId}) on conflict (id) do nothing`
      }
      await sql`
        insert into ${sql(tables.checkpoints)} (workflow_id, seq, state, at)
        values (${workflowId}, ${seq}, ${state === undefined ? null : json(state)}, now())`
    },

    async latest(workflowId): Promise<Checkpoint | null> {
      await ready()
      const [row] = await sql<{ seq: number; state: unknown; at: Date }[]>`
        select seq, state, at from ${sql(tables.checkpoints)}
        where workflow_id = ${workflowId} order by seq desc, id desc limit 1`
      return row ? { workflowId, seq: row.seq, state: row.state, at: row.at.toISOString() } : null
    },

    async list(listOptions = {}): Promise<WorkflowPage> {
      await ready()
      const limit = listLimit(listOptions)
      let after: [string, string] | undefined
      if (listOptions.cursor !== undefined) {
        try {
          after = JSON.parse(listOptions.cursor) as [string, string]
        } catch {
          after = undefined
        }
        if (!Array.isArray(after) || after.length !== 2 || !after.every((part) => typeof part === "string")) {
          throw new TypeError(`Unknown list cursor "${listOptions.cursor}".`)
        }
      }
      // The cursor keeps Postgres's own text for updated_at: a JS Date would drop the microseconds.
      const rows = await sql<{ id: string; last_seq: number; created: Date; updated_at: Date; at_text: string }[]>`
        select w.id, w.last_seq, w.updated_at, w.updated_at::text as at_text,
          (select e.at from ${sql(tables.events)} e where e.workflow_id = w.id and e.seq = 1) as created
        from ${sql(tables.workflows)} w
        where w.last_seq > 0 ${after ? sql`and (w.updated_at, w.id) < (${after[0]}::timestamptz, ${after[1]})` : sql``}
        order by w.updated_at desc, w.id desc
        limit ${limit + 1}`
      const page = rows.slice(0, limit)
      const last = page.at(-1)
      return {
        workflows: page.map((row) => ({
          workflowId: row.id,
          lastSeq: row.last_seq,
          createdAt: row.created.toISOString(),
          updatedAt: row.updated_at.toISOString(),
        })),
        ...(rows.length > limit && last ? { cursor: JSON.stringify([last.at_text, last.id]) } : {}),
      }
    },

    subscribe(workflowId, read: ReadOptions, listener, onError) {
      const subscription: Subscription = { cursor: undefined, listener }
      let entry = followed.get(workflowId)
      if (!entry) {
        entry = { subscriptions: new Set(), pump: Promise.resolve(), queued: false }
        followed.set(workflowId, entry)
      }
      entry.subscriptions.add(subscription)

      const start = (async () => {
        await ready()
        await listen()
        if (read.after !== undefined) {
          subscription.cursor = read.after
        } else {
          const [workflow] = await sql<{ last_seq: number }[]>`
            select last_seq from ${sql(tables.workflows)} where id = ${workflowId}`
          subscription.cursor = workflow?.last_seq ?? 0
        }
        fetchFor(workflowId)
      })().catch((error: unknown) => {
        if (closed) return
        // Nothing will be delivered: drop the subscription and tell the caller, so it stops waiting (review 7.7).
        followed.get(workflowId)?.subscriptions.delete(subscription)
        if (onError) onError(error)
        else console.error(`Route SDK store-sql: could not subscribe to "${workflowId}".`, error)
      })
      let pending = starting.get(workflowId)
      if (!pending) starting.set(workflowId, (pending = new Set()))
      pending.add(start)
      void start.then(() => {
        pending.delete(start)
        if (!pending.size && starting.get(workflowId) === pending) starting.delete(workflowId)
      })

      return () => {
        const current = followed.get(workflowId)
        current?.subscriptions.delete(subscription)
        if (current && !current.subscriptions.size) followed.delete(workflowId)
      }
    },

    async exclusive(workflowId, run) {
      await ready()
      // A session lock on a connection of its own: it ends with the connection, so a crashed holder frees it.
      const key = `${prefix}${workflowId}`
      const connection = await sql.reserve()
      try {
        await connection`select pg_advisory_lock(hashtext(${key}))`
        try {
          return await run()
        } finally {
          await connection`select pg_advisory_unlock(hashtext(${key}))`.catch(() => {})
        }
      } finally {
        connection.release()
      }
    },

    async close() {
      closed = true
      followed.clear()
      const request = listening
      listening = undefined
      if (request) await (await request).unlisten()
    },
  }
}
