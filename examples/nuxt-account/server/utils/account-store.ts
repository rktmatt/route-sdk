/** Demo only: one in-memory account, reset on server restart. A real app reads its database here. */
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

export const account = {
  profile: { name: "Demo User", email: "demo@example.com", timezone: "Europe/Paris" } as Profile,
  notifications: { securityAlerts: true, productUpdates: false, digest: "weekly" } as Notifications,
}
