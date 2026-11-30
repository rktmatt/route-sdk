import {
  IDEMPOTENCY_STORE_CONTRACT,
  type ActResponse,
  type IdempotencyClaim,
  type IdempotencyStore,
} from "@route-sdk/core"
import type { Sql } from "postgres"
import { migrate, tablesFor } from "./migrations.ts"

export interface PostgresIdempotencyStoreOptions {
  /** Prefix of the table names. Defaults to `route_sdk_`. Use the same one as the execution store. */
  prefix?: string
  /** Run `migrate()` before the first query. Defaults to true. */
  migrate?: boolean
}

interface KeyRow {
  capability: string
  status: number | null
  response: ActResponse | null
}

const PURGE_EVERY_MS = 60_000

/**
 * An `IdempotencyStore` on Postgres, so a retry that reaches another server instance replays the first response.
 *
 * ```ts
 * createRouteHandler({ capabilities, idempotency: { store: createPostgresIdempotencyStore(sql) } })
 * ```
 */
export function createPostgresIdempotencyStore(
  sql: Sql,
  options: PostgresIdempotencyStoreOptions = {},
): IdempotencyStore {
  const prefix = options.prefix ?? "route_sdk_"
  const table = tablesFor(prefix).idempotency
  let migrated: Promise<void> | undefined
  const ready = () => {
    if (options.migrate === false) return Promise.resolve()
    migrated ??= migrate(sql, { prefix })
    return migrated
  }
  let purgedAt = 0

  return {
    idempotencyContract: IDEMPOTENCY_STORE_CONTRACT,

    async claim(key, capability, { now, leaseUntil }): Promise<IdempotencyClaim> {
      await ready()
      if (Date.parse(now) - purgedAt > PURGE_EVERY_MS) {
        purgedAt = Date.parse(now)
        await sql`delete from ${sql(table)} where coalesce(expires_at, lease_until) <= ${now}`
      }
      // A row that a release deletes between the two statements: try again.
      for (let attempt = 0; attempt < 3; attempt++) {
        // Inserting, or taking over a passed lease or an expired response, locks the row: one caller wins.
        const claimed = await sql`
          insert into ${sql(table)} (key, capability, lease_until) values (${key}, ${capability}, ${leaseUntil})
          on conflict (key) do update
            set capability = excluded.capability, lease_until = excluded.lease_until,
              status = null, response = null, expires_at = null
            where (${sql(table)}.status is null and ${sql(table)}.lease_until <= ${now})
              or (${sql(table)}.status is not null and ${sql(table)}.expires_at <= ${now})
          returning key`
        if (claimed.length) return { state: "claimed" }
        const [held] = await sql<KeyRow[]>`select capability, status, response from ${sql(table)} where key = ${key}`
        if (!held) continue
        return held.status === null || held.response === null
          ? { state: "pending", capability: held.capability }
          : { state: "done", capability: held.capability, status: held.status, response: held.response }
      }
      throw new Error(`store-sql: could not claim idempotency key "${key}".`)
    },

    async settle(key, record, expiresAt) {
      await ready()
      await sql`
        update ${sql(table)}
        set status = ${record.status}, response = ${sql.json(record.response)}, expires_at = ${expiresAt}
        where key = ${key} and status is null`
    },

    async release(key) {
      await ready()
      await sql`delete from ${sql(table)} where key = ${key} and status is null`
    },
  }
}
