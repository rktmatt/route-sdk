/**
 * Demo only: one in-memory account per browser session, so visitors of a deployed demo don't share
 * state. It resets when the server restarts. A real app reads its database here.
 */
export interface Profile {
  name: string
  email: string
  timezone: string
}

export interface Notifications {
  securityAlerts: boolean
  productUpdates: boolean
  digest: "daily" | "weekly" | "never"
}

export interface Account {
  profile: Profile
  notifications: Notifications
}

export interface DemoContext {
  account: Account
}

export const SESSION_COOKIE = "demo_session"
const MAX_ACCOUNTS = 5_000
const accounts = new Map<string, Account>()

const fresh = (): Account => ({
  profile: { name: "Demo User", email: "demo@example.com", timezone: "Europe/Paris" },
  notifications: { securityAlerts: true, productUpdates: false, digest: "weekly" },
})

export function accountFor(session: string | undefined): Account {
  if (!session) return fresh()
  let account = accounts.get(session)
  if (account) {
    accounts.delete(session) // re-insert: the map's order is least recently used first
  } else {
    account = fresh()
  }
  accounts.set(session, account)
  const oldest = accounts.keys().next()
  if (accounts.size > MAX_ACCOUNTS && !oldest.done) accounts.delete(oldest.value)
  return account
}
