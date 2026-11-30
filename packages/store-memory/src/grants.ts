import { GRANT_STORE_CONTRACT, type GrantStore, type StoredGrant, type StoredTicket } from "@route-sdk/core"

export interface MemoryGrantStore extends GrantStore {
  readonly simulation: true
  /** Forget every grant and ticket. */
  clear(): void
  /** A copy of every grant and ticket, to pass back as `initial`. */
  snapshot(): MemoryGrantStoreSnapshot
}

/** Everything a memory grant store holds, as plain data. Tokens and tickets are in it only as their hashes. */
export interface MemoryGrantStoreSnapshot {
  grants: StoredGrant[]
  tickets: StoredTicket[]
}

export interface MemoryGrantStoreOptions {
  /**
   * How long a grant is kept after it expires or is revoked, for history that names it. Defaults to 30 days.
   * Expired tickets are dropped at once.
   */
  retainEndedGrantsMs?: number
  /** Clock for the purge. Defaults to the system clock. */
  now?: () => Date
  /** Start from a `snapshot()`, such as one a service worker kept in IndexedDB. */
  initial?: MemoryGrantStoreSnapshot
}

const DAY = 24 * 60 * 60 * 1000

/**
 * A `GrantStore` in this process's memory. For development and tests: grants are lost on restart, and not
 * shared between server instances. Ended grants and expired tickets are purged as new ones arrive.
 */
export function createMemoryGrantStore(options: MemoryGrantStoreOptions = {}): MemoryGrantStore {
  const grants = new Map<string, StoredGrant>()
  const tickets = new Map<string, StoredTicket>()
  for (const grant of options.initial?.grants ?? []) grants.set(grant.tokenHash, structuredClone(grant))
  for (const ticket of options.initial?.tickets ?? []) tickets.set(ticket.hash, structuredClone(ticket))
  const retain = options.retainEndedGrantsMs ?? 30 * DAY
  const clock = options.now ?? (() => new Date())
  const byId = (id: string) => [...grants.values()].find((grant) => grant.id === id)

  /** Drop expired tickets, and grants that ended more than `retain` ago. */
  const purge = () => {
    const at = clock().getTime()
    for (const [hash, ticket] of tickets) if (Date.parse(ticket.expiresAt) <= at) tickets.delete(hash)
    for (const [hash, grant] of grants) {
      const ended = Math.min(Date.parse(grant.expiresAt), grant.revokedAt ? Date.parse(grant.revokedAt) : Infinity)
      if (ended + retain <= at) grants.delete(hash)
    }
  }

  return {
    grantContract: GRANT_STORE_CONTRACT,
    // Lost on restart and never shared: it can only hold development grants.
    simulation: true,

    async createGrant(grant) {
      purge()
      grants.set(grant.tokenHash, structuredClone(grant))
    },

    async grantByToken(tokenHash) {
      const grant = grants.get(tokenHash)
      return grant ? structuredClone(grant) : null
    },

    async activeGrants(userId, now) {
      const at = Date.parse(now)
      return [...grants.values()]
        .filter((grant) => grant.userId === userId && !grant.revokedAt && Date.parse(grant.expiresAt) > at)
        .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .map((grant) => structuredClone(grant))
    },

    async revokeGrant(id, userId, at) {
      const grant = byId(id)
      if (!grant || grant.userId !== userId) return false
      grant.revokedAt ??= at
      return true
    },

    async revokeAll(userId, at) {
      const when = Date.parse(at)
      const revoked: string[] = []
      for (const grant of grants.values()) {
        if (grant.userId !== userId || grant.revokedAt || Date.parse(grant.expiresAt) <= when) continue
        grant.revokedAt = at
        revoked.push(grant.id)
      }
      return revoked
    },

    async createTicket(ticket) {
      purge()
      tickets.set(ticket.hash, structuredClone(ticket))
    },

    async takeTicket(hash, now) {
      const ticket = tickets.get(hash)
      tickets.delete(hash)
      return ticket && Date.parse(ticket.expiresAt) > Date.parse(now) ? ticket : null
    },

    snapshot() {
      return { grants: structuredClone([...grants.values()]), tickets: structuredClone([...tickets.values()]) }
    },

    clear() {
      grants.clear()
      tickets.clear()
    },
  }
}
