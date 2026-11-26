/** Request header carrying a delegation grant's token on agent calls. See docs/design/008. */
export const GRANT_HEADER = "route-grant"
/** Request header carrying a one-time ticket on a person's call that an agent couldn't make. */
export const TICKET_HEADER = "route-ticket"
/** Reserved capability id a ticket names to approve a grant. */
export const GRANT_CAPABILITY = "route.grant"

/** Version of the `GrantStore` contract. A breaking change to the interface increments it. */
export const GRANT_STORE_CONTRACT = 1

/** A delegation grant, as the person and the agent may see it. Never holds the token. */
export interface Grant {
  id: string
  userId: string
  sessionId: string
  agent: { name: string }
  /** Capability ids, prefix globs such as `account.*`, or `*`. */
  scopes: string[]
  /** ISO 8601. */
  createdAt: string
  expiresAt: string
  revokedAt?: string
}

/** A grant as `GET {base}/grants` lists it to its user. */
export interface GrantView {
  id: string
  agent: { name: string }
  scopes: string[]
  createdAt: string
  expiresAt: string
  /** Whether it belongs to the session that asked. */
  current: boolean
}

/** A grant as a store keeps it: with the SHA-256 of its token, hex-encoded. */
export interface StoredGrant extends Grant {
  tokenHash: string
}

export interface StoredTicket {
  /** SHA-256 of the ticket, hex-encoded. */
  hash: string
  sessionId: string
  capability: string
  expiresAt: string
}

/**
 * Where grants and tickets live. A public, versioned contract (docs/design/008): adapters pass
 * `runGrantStoreConformance` from `@route-sdk/store-conformance`.
 */
export interface GrantStore {
  readonly grantContract: typeof GRANT_STORE_CONTRACT
  createGrant(grant: StoredGrant): Promise<void>
  grantByToken(tokenHash: string): Promise<StoredGrant | null>
  /** The user's grants that are neither revoked nor expired at `now`, oldest first. */
  activeGrants(userId: string, now: string): Promise<StoredGrant[]>
  /** Revoke one of the user's grants. False if the user has no such grant. Revoking twice keeps the first time. */
  revokeGrant(id: string, userId: string, at: string): Promise<boolean>
  createTicket(ticket: StoredTicket): Promise<void>
  /** Read and delete in one step, so a ticket is used once across every instance. Null if unknown or expired. */
  takeTicket(hash: string, now: string): Promise<StoredTicket | null>
}

/** Throws unless `store` implements this version of the grant store contract. */
export function assertGrantStoreContract(store: GrantStore): void {
  if (store.grantContract !== GRANT_STORE_CONTRACT) {
    throw new TypeError(
      `This store implements GrantStore contract ${String(store.grantContract)}, but Route SDK needs ${String(GRANT_STORE_CONTRACT)}.`,
    )
  }
}

const SCOPE = /^(\*|[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*(\.\*)?)$/

/** Whether `scope` is a capability id, a prefix glob (`account.*`), or `*`. */
export function isScope(scope: string): boolean {
  return SCOPE.test(scope)
}

/** Whether one of the scopes covers the capability id. */
export function scopeMatches(scopes: readonly string[], capability: string): boolean {
  return scopes.some(
    (scope) =>
      scope === "*" || scope === capability || (scope.endsWith(".*") && capability.startsWith(scope.slice(0, -1))),
  )
}

/** Whether a grant can be used now. */
export function isGrantActive(grant: Grant, now: Date = new Date()): boolean {
  return !grant.revokedAt && Date.parse(grant.expiresAt) > now.getTime()
}
