import { GRANT_STORE_CONTRACT, type GrantStore, type StoredGrant, type StoredTicket } from "@route-sdk/core"
import type { Sql } from "postgres"
import { migrate, tablesFor } from "./migrations.ts"

export interface PostgresGrantStoreOptions {
  /** Prefix of the table names. Defaults to `route_sdk_`. Use the same one as the execution store. */
  prefix?: string
  /** Run `migrate()` before the first query. Defaults to true. */
  migrate?: boolean
}

interface GrantRow {
  token_hash: string
  id: string
  user_id: string
  session_id: string
  binding: "session" | "user"
  agent: { name: string }
  scopes: string[]
  created_at: Date
  expires_at: Date
  revoked_at: Date | null
}

interface TicketRow {
  hash: string
  session_id: string
  capability: string
  expires_at: Date
}

const fromGrant = (row: GrantRow): StoredGrant => ({
  id: row.id,
  userId: row.user_id,
  sessionId: row.session_id,
  ...(row.binding === "user" ? { binding: "user" as const } : {}),
  agent: row.agent,
  scopes: row.scopes,
  createdAt: row.created_at.toISOString(),
  expiresAt: row.expires_at.toISOString(),
  ...(row.revoked_at ? { revokedAt: row.revoked_at.toISOString() } : {}),
  tokenHash: row.token_hash,
})

const fromTicket = (row: TicketRow): StoredTicket => ({
  hash: row.hash,
  sessionId: row.session_id,
  capability: row.capability,
  expiresAt: row.expires_at.toISOString(),
})

/** A `GrantStore` on Postgres, through postgres.js, in the same database as `createPostgresStore`. */
export function createPostgresGrantStore(sql: Sql, options: PostgresGrantStoreOptions = {}): GrantStore {
  const prefix = options.prefix ?? "route_sdk_"
  const tables = tablesFor(prefix)
  let migrated: Promise<void> | undefined
  const ready = () => {
    if (options.migrate === false) return Promise.resolve()
    migrated ??= migrate(sql, { prefix })
    return migrated
  }

  return {
    grantContract: GRANT_STORE_CONTRACT,

    async createGrant(grant) {
      await ready()
      await sql`
        insert into ${sql(tables.grants)}
          (token_hash, id, user_id, session_id, binding, agent, scopes, created_at, expires_at, revoked_at)
        values (
          ${grant.tokenHash}, ${grant.id}, ${grant.userId}, ${grant.sessionId}, ${grant.binding ?? "session"},
          ${sql.json(grant.agent)}, ${grant.scopes},
          ${grant.createdAt}, ${grant.expiresAt}, ${grant.revokedAt ?? null}
        )`
    },

    async grantByToken(tokenHash) {
      await ready()
      const [row] = await sql<GrantRow[]>`select * from ${sql(tables.grants)} where token_hash = ${tokenHash}`
      return row ? fromGrant(row) : null
    },

    async activeGrants(userId, now) {
      await ready()
      const rows = await sql<GrantRow[]>`
        select * from ${sql(tables.grants)}
        where user_id = ${userId} and revoked_at is null and expires_at > ${now}
        order by created_at, id`
      return rows.map(fromGrant)
    },

    async revokeGrant(id, userId, at) {
      await ready()
      const rows = await sql`
        update ${sql(tables.grants)} set revoked_at = coalesce(revoked_at, ${at})
        where id = ${id} and user_id = ${userId}
        returning id`
      return rows.length > 0
    },

    async createTicket(ticket) {
      await ready()
      // Expired tickets are never taken: clear them as new ones arrive.
      await sql`delete from ${sql(tables.tickets)} where expires_at <= now() - interval '1 hour'`
      await sql`
        insert into ${sql(tables.tickets)} (hash, session_id, capability, expires_at)
        values (${ticket.hash}, ${ticket.sessionId}, ${ticket.capability}, ${ticket.expiresAt})`
    },

    async takeTicket(hash, now) {
      await ready()
      const [row] = await sql<TicketRow[]>`delete from ${sql(tables.tickets)} where hash = ${hash} returning *`
      return row && row.expires_at.getTime() > Date.parse(now) ? fromTicket(row) : null
    },
  }
}
