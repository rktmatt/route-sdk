import { createEvent } from "@route-sdk/core"
import {
  runGrantStoreConformance,
  runIdempotencyStoreConformance,
  runStoreConformance,
} from "@route-sdk/store-conformance"
import postgres from "postgres"
import { afterAll, describe, expect, it, vi } from "vitest"
import {
  createPostgresEventBus,
  createPostgresGrantStore,
  createPostgresIdempotencyStore,
  createPostgresStore,
  migrate,
  SCHEMA_VERSION,
  type PostgresStore,
} from "../src/index.ts"

/** Set in CI by the Postgres service container. Without it these tests are skipped. */
const url = process.env.ROUTE_SDK_POSTGRES_URL

const draft = (workflowId: string, idempotencyKey?: string) =>
  createEvent({
    workflowId,
    type: "action.requested",
    actor: { kind: "agent" },
    ...(idempotencyKey ? { idempotencyKey } : {}),
  })

let counter = 0
const workflow = () => `wf_sql_${Date.now().toString(36)}_${++counter}`

// Postgres connects lazily, so nothing is opened when the block is skipped.
describe.skipIf(!url)("on Postgres (ROUTE_SDK_POSTGRES_URL)", () => {
  const sql = postgres(url ?? "", { onnotice: () => {} })
  afterAll(() => sql.end())

  runStoreConformance("store-sql", {
    create: () => createPostgresStore(sql),
    dispose: (store) => (store as PostgresStore).close(),
  })
  runGrantStoreConformance("store-sql", { create: () => createPostgresGrantStore(sql) })
  runIdempotencyStoreConformance("store-sql", { create: () => createPostgresIdempotencyStore(sql) })

  describe("store-sql", () => {
    it("holds a workflow's lock across instances, and frees it when the holder's connection drops", async () => {
      const id = workflow()
      const other = postgres(url ?? "", { onnotice: () => {}, max: 2 })
      const a = createPostgresStore(sql)
      const b = createPostgresStore(other)
      const log: string[] = []
      let release: (() => void) | undefined
      const first = a.exclusive(id, async () => {
        log.push("a:in")
        await new Promise<void>((resolve) => (release = resolve))
        log.push("a:out")
      })
      await vi.waitFor(() => expect(release).toBeDefined())
      const second = b.exclusive(id, async () => void log.push("b:in"))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(log).toEqual(["a:in"])
      release?.()
      await Promise.all([first, second])
      expect(log).toEqual(["a:in", "a:out", "b:in"])

      // A holder whose process dies: its connection ends, and the lock with it.
      let hang: (() => void) | undefined
      void b.exclusive(id, () => new Promise<void>((resolve) => (hang = resolve))).catch(() => {})
      await vi.waitFor(() => expect(hang).toBeDefined())
      await other.end({ timeout: 0 })
      await expect(a.exclusive(id, async () => "free")).resolves.toBe("free")
      hang?.()
    })

    it("purges grants ended more than the retention ago, and expired tickets", async () => {
      const store = createPostgresGrantStore(sql)
      const day = 24 * 3_600_000
      const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
      const grant = (expiresAt: string) => {
        const id = workflow().replace("wf_", "grant_")
        return {
          id,
          userId: "u_purge",
          sessionId: "s1",
          agent: { name: "Agent" },
          scopes: ["*"],
          createdAt: ago(60 * day),
          expiresAt,
          tokenHash: `hash_${id}`,
        }
      }
      const old = grant(ago(40 * day))
      const recent = grant(ago(10 * day))
      await store.createGrant(old)
      await store.createGrant(recent)
      const ticket = { hash: `t_${workflow()}`, sessionId: "s1", capability: "a.b", expiresAt: ago(1000) }
      await store.createTicket(ticket)
      await store.createGrant(grant(new Date(Date.now() + day).toISOString()))

      expect(await store.grantByToken(old.tokenHash)).toBeNull()
      expect(await store.grantByToken(recent.tokenHash)).not.toBeNull()
      const [left] = await sql`select 1 from route_sdk_tickets where hash = ${ticket.hash}`
      expect(left).toBeUndefined()
    })

    it("carries server events between instances, once each", async () => {
      const other = postgres(url ?? "", { onnotice: () => {} })
      const prefix = `bus_${Date.now().toString(36)}_`
      const a = createPostgresEventBus(sql, { prefix })
      const b = createPostgresEventBus(other, { prefix })
      const onA = vi.fn()
      const onB = vi.fn()
      a.subscribe(onA)
      b.subscribe(onB)
      // LISTEN is set up on the first subscriber: give both a moment to start.
      await new Promise((resolve) => setTimeout(resolve, 200))

      a.publish({ type: "grant.revoked", grantId: "grant_1", userId: "u1" })
      await vi.waitFor(() =>
        expect(onB).toHaveBeenCalledWith({ type: "grant.revoked", grantId: "grant_1", userId: "u1" }),
      )
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(onA).toHaveBeenCalledOnce()
      expect(onB).toHaveBeenCalledOnce()

      await a.close()
      await b.close()
      await other.end()
    })

    it("tells a subscriber when its subscription can't start", async () => {
      const broken = postgres("postgres://nobody@127.0.0.1:1/none", { connect_timeout: 1, onnotice: () => {} })
      const store = createPostgresStore(broken, { migrate: false })
      const onError = vi.fn()
      store.subscribe(workflow(), {}, () => {}, onError)
      await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce(), { timeout: 5000 })
      await store.close()
      await broken.end({ timeout: 0 })
    })

    it("keeps seq gapless when instances append at the same time", async () => {
      const id = workflow()
      const a = createPostgresStore(sql)
      const b = createPostgresStore(sql)
      await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).append(id, [draft(id), draft(id)])))
      const seqs: number[] = []
      for await (const event of a.read(id)) seqs.push(event.seq)
      expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    })

    it("delivers appends made by another instance", async () => {
      const id = workflow()
      const writer = createPostgresStore(sql)
      const other = postgres(url ?? "", { onnotice: () => {}, max: 2 })
      const reader = createPostgresStore(other)
      const seen: number[] = []
      const stop = reader.subscribe(id, { after: 0 }, (event) => seen.push(event.seq))
      await writer.append(id, [draft(id)])
      await vi.waitFor(() => expect(seen).toEqual([1]))
      await writer.append(id, [draft(id), draft(id)])
      await vi.waitFor(() => expect(seen).toEqual([1, 2, 3]))
      stop()
      await reader.close()
      await other.end()
    })

    it("keeps one idempotent event when instances race on the same key", async () => {
      const id = workflow()
      const stores = [createPostgresStore(sql), createPostgresStore(sql), createPostgresStore(sql)]
      const results = await Promise.all(stores.map((store) => store.append(id, [draft(id, "once")])))
      expect(new Set(results.map(([event]) => event?.id)).size).toBe(1)
    })

    it("migrates once, however many times it runs", async () => {
      const prefix = `t${Date.now().toString(36)}_`
      await Promise.all([migrate(sql, { prefix }), migrate(sql, { prefix }), migrate(sql, { prefix })])
      const rows = await sql<{ version: number }[]>`select version from ${sql(`${prefix}migrations`)}`
      expect(rows.map((r) => r.version).toSorted((a, b) => a - b)).toEqual(
        Array.from({ length: SCHEMA_VERSION }, (_, i) => i + 1),
      )

      const store = createPostgresStore(sql, { prefix, migrate: false })
      const id = workflow()
      expect((await store.append(id, [draft(id)]))[0]?.seq).toBe(1)
      await sql.unsafe(
        ["checkpoints", "events", "workflows", "grants", "tickets", "migrations"]
          .map((t) => `drop table ${prefix}${t};`)
          .join(""),
      )
    })
  })
})

describe("createPostgresStore", () => {
  it("rejects a prefix that isn't a plain identifier", () => {
    expect(() => createPostgresStore({} as never, { prefix: 'x"; drop table users; --' })).toThrow(/prefix/)
  })
})
