import { GRANT_STORE_CONTRACT, type GrantStore, type StoredGrant } from "@route-sdk/core"
import { describe, expect, it } from "vitest"

export interface GrantConformanceOptions {
  /** A store with no data. Called once per test. */
  create: () => GrantStore | Promise<GrantStore>
  /** Releases the store after each test. */
  dispose?: (store: GrantStore) => void | Promise<void>
}

const HOUR = 60 * 60 * 1000
// Now, to the second: stores may purge what ended long ago by their own clock, so fixtures must be current.
const T0 = Math.floor(Date.now() / 1000) * 1000
const at = (ms: number) => new Date(T0 + ms).toISOString()

/**
 * The `GrantStore` contract as tests (docs/design/008). Call it at the top level of a Vitest test file, like
 * `runStoreConformance`.
 */
export function runGrantStoreConformance(name: string, options: GrantConformanceOptions): void {
  let counter = 0
  /** Fresh ids per use, so stores that keep data between tests still pass. */
  const unique = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${++counter}`
  const grant = (overrides: Partial<StoredGrant> = {}): StoredGrant => ({
    id: unique("grant"),
    userId: unique("user"),
    sessionId: unique("session"),
    agent: { name: "Test agent" },
    scopes: ["account.*", "billing.read"],
    createdAt: at(0),
    expiresAt: at(8 * HOUR),
    tokenHash: unique("hash"),
    ...overrides,
  })

  async function withStore(run: (store: GrantStore) => Promise<void>): Promise<void> {
    const store = await options.create()
    try {
      await run(store)
    } finally {
      await options.dispose?.(store)
    }
  }

  describe(`GrantStore conformance: ${name}`, () => {
    it("implements this contract version", () =>
      withStore(async (store) => {
        expect(store.grantContract).toBe(GRANT_STORE_CONTRACT)
      }))

    describe("grants", () => {
      it("finds a grant by its token hash, as it was created", () =>
        withStore(async (store) => {
          const created = grant()
          await store.createGrant(created)
          expect(await store.grantByToken(created.tokenHash)).toEqual(created)
          expect(await store.grantByToken(unique("hash"))).toBeNull()
        }))

      it("keeps a grant's binding to its user", () =>
        withStore(async (store) => {
          const created = grant({ binding: "user" })
          await store.createGrant(created)
          expect(await store.grantByToken(created.tokenHash)).toEqual(created)
        }))

      it("doesn't let callers change a stored grant through the objects it takes or returns", () =>
        withStore(async (store) => {
          const created = grant()
          await store.createGrant(created)
          created.scopes.push("*")
          const found = await store.grantByToken(created.tokenHash)
          found?.scopes.push("*")
          expect((await store.grantByToken(created.tokenHash))?.scopes).toEqual(["account.*", "billing.read"])
        }))

      it("lists a user's active grants, oldest first, across sessions", () =>
        withStore(async (store) => {
          const userId = unique("user")
          const later = grant({ userId, createdAt: at(HOUR) })
          const first = grant({ userId, createdAt: at(0) })
          const expired = grant({ userId, expiresAt: at(HOUR) })
          const revoked = grant({ userId })
          const someoneElse = grant()
          for (const g of [later, first, expired, revoked, someoneElse]) await store.createGrant(g)
          await store.revokeGrant(revoked.id, userId, at(10))

          const active = await store.activeGrants(userId, at(2 * HOUR))
          expect(active.map((g) => g.id)).toEqual([first.id, later.id])
        }))

      it("revokes only the user's own grant, once", () =>
        withStore(async (store) => {
          const created = grant()
          await store.createGrant(created)
          expect(await store.revokeGrant(created.id, unique("user"), at(1))).toBe(false)
          expect((await store.grantByToken(created.tokenHash))?.revokedAt).toBeUndefined()

          expect(await store.revokeGrant(created.id, created.userId, at(1))).toBe(true)
          expect(await store.revokeGrant(created.id, created.userId, at(2))).toBe(true)
          expect((await store.grantByToken(created.tokenHash))?.revokedAt).toBe(at(1))
          expect(await store.revokeGrant(unique("grant"), created.userId, at(1))).toBe(false)
        }))

      it("revokes all of a user's active grants at once, and says which", () =>
        withStore(async (store) => {
          const userId = unique("user")
          const session = grant({ userId })
          const outside = grant({ userId, binding: "user" })
          const already = grant({ userId })
          const expired = grant({ userId, expiresAt: at(HOUR) })
          const someoneElse = grant()
          for (const created of [session, outside, already, expired, someoneElse]) await store.createGrant(created)
          await store.revokeGrant(already.id, userId, at(1))

          const revoked = await store.revokeAll(userId, at(2 * HOUR))
          expect(revoked.toSorted()).toEqual([session.id, outside.id].toSorted())
          expect(await store.activeGrants(userId, at(2 * HOUR))).toEqual([])
          expect((await store.grantByToken(session.tokenHash))?.revokedAt).toBe(at(2 * HOUR))
          expect((await store.grantByToken(already.tokenHash))?.revokedAt).toBe(at(1))
          expect(await store.activeGrants(someoneElse.userId, at(2 * HOUR))).toHaveLength(1)
          expect(await store.revokeAll(userId, at(3 * HOUR))).toEqual([])
        }))
    })

    describe("tickets", () => {
      const ticket = (overrides: { expiresAt?: string } = {}) => ({
        hash: unique("ticket"),
        sessionId: unique("session"),
        capability: "account.change-password",
        expiresAt: at(2 * 60 * 1000),
        ...overrides,
      })

      it("takes a ticket once", () =>
        withStore(async (store) => {
          const created = ticket()
          await store.createTicket(created)
          expect(await store.takeTicket(created.hash, at(0))).toEqual(created)
          expect(await store.takeTicket(created.hash, at(0))).toBeNull()
        }))

      it("gives a ticket to only one of several concurrent takers", () =>
        withStore(async (store) => {
          const created = ticket()
          await store.createTicket(created)
          const taken = await Promise.all(Array.from({ length: 5 }, () => store.takeTicket(created.hash, at(0))))
          expect(taken.filter(Boolean)).toHaveLength(1)
        }))

      it("refuses an expired or unknown ticket", () =>
        withStore(async (store) => {
          const created = ticket({ expiresAt: at(1000) })
          await store.createTicket(created)
          expect(await store.takeTicket(created.hash, at(1000))).toBeNull()
          expect(await store.takeTicket(unique("ticket"), at(0))).toBeNull()
        }))
    })
  })
}
