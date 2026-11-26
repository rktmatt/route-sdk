import { GRANT_STORE_CONTRACT, type GrantStore, type StoredGrant, type StoredTicket } from "@route-sdk/core"

export interface MemoryGrantStore extends GrantStore {
  /** Forget every grant and ticket. */
  clear(): void
}

/**
 * A `GrantStore` in this process's memory. For development and tests: grants are lost on restart, and not
 * shared between server instances.
 */
export function createMemoryGrantStore(): MemoryGrantStore {
  const grants = new Map<string, StoredGrant>()
  const tickets = new Map<string, StoredTicket>()
  const byId = (id: string) => [...grants.values()].find((grant) => grant.id === id)

  return {
    grantContract: GRANT_STORE_CONTRACT,

    async createGrant(grant) {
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

    async createTicket(ticket) {
      tickets.set(ticket.hash, structuredClone(ticket))
    },

    async takeTicket(hash, now) {
      const ticket = tickets.get(hash)
      tickets.delete(hash)
      return ticket && Date.parse(ticket.expiresAt) > Date.parse(now) ? ticket : null
    },

    clear() {
      grants.clear()
      tickets.clear()
    },
  }
}
