import { createEvent } from "@route-sdk/core"
import { runGrantStoreConformance, runStoreConformance } from "@route-sdk/store-conformance"
import postgres from "postgres"
import { afterAll, describe, expect, it, vi } from "vitest"
import {
  createPostgresGrantStore,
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

  describe("store-sql", () => {
    it("keeps seq gapless when instances append at the same time", async () => {
      const id = workflow()
      const a = createPostgresStore(sql)
      const b = createPostgresStore(sql)
      await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).append(id, [draft(id), draft(id)])))
      const seqs: number[] = []
      for await (const event of a.read(id, { audience: "agent" })) seqs.push(event.seq)
      expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    })

    it("delivers appends made by another instance", async () => {
      const id = workflow()
      const writer = createPostgresStore(sql)
      const other = postgres(url ?? "", { onnotice: () => {}, max: 2 })
      const reader = createPostgresStore(other)
      const seen: number[] = []
      const stop = reader.subscribe(id, { audience: "user", after: 0 }, (event) => seen.push(event.seq))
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
