import { defineAction, defineQuery, type HandlerContext } from "@route-sdk/core"
import { z } from "zod"
import type { DemoContext } from "./store.ts"

const signedIn = ({ principal }: { principal: { authenticated: boolean } }) => principal.authenticated

export const profile = defineQuery({
  id: "account.profile",
  description: "Read the signed-in user's profile: display name, email and timezone.",
  input: z.object({}),
  owner: "shared",
  permission: signedIn,
  surfaces: [{ id: "profile-form", kind: "page", href: "/settings/profile" }],
  handler: (_input, { principal, ctx }: HandlerContext<DemoContext>) => ({
    userId: principal.userId,
    ...ctx.account.profile,
  }),
})

// Shared: the agent may do this on the user's behalf, in one call, without opening any page.
export const updateProfile = defineAction({
  id: "account.update-profile",
  description: "Change the signed-in user's display name or timezone.",
  input: z.object({
    name: z.string().trim().min(1).max(60).optional(),
    timezone: z.string().min(1).optional(),
  }),
  owner: "shared",
  permission: signedIn,
  surfaces: [{ id: "profile-form", kind: "page", href: "/settings/profile" }],
  handler: (input, { ctx }: HandlerContext<DemoContext>) => {
    Object.assign(ctx.account.profile, Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)))
    return { ...ctx.account.profile }
  },
})

// An app that registers an embedded opener for "notifications-panel" (the web components example)
// opens that; the others navigate to the page.
const notificationSurfaces = [
  { id: "notifications-panel", kind: "embedded" as const },
  { id: "notifications-form", kind: "page" as const, href: "/settings/notifications" },
]

export const notifications = defineQuery({
  id: "account.notifications",
  description: "Read which email notifications the signed-in user receives.",
  input: z.object({}),
  owner: "shared",
  permission: signedIn,
  surfaces: notificationSurfaces,
  handler: (_input, { ctx }: HandlerContext<DemoContext>) => ({ ...ctx.account.notifications }),
})

// Shared, but `confirm`: the agent may prepare the form, the user saves it.
export const updateNotifications = defineAction({
  id: "account.update-notifications",
  description:
    "Choose which email notifications the signed-in user receives: security alerts, product updates and the activity digest.",
  input: z.object({
    securityAlerts: z.boolean(),
    productUpdates: z.boolean(),
    digest: z.enum(["daily", "weekly", "never"]),
  }),
  owner: "shared",
  confirm: true,
  permission: signedIn,
  surfaces: notificationSurfaces,
  handler: (input, { ctx }: HandlerContext<DemoContext>) => {
    ctx.account.notifications = input
    return { ...ctx.account.notifications }
  },
})

// User-owned: the agent can open the form, never fill or submit it.
export const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the signed-in user's password and revoke other sessions.",
  input: z.object({ current: z.string(), next: z.string().min(12) }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  // A count, not a secret: the agent may read it back after the handoff (closed by default for user-owned).
  outputPolicy: { visibility: { agent: "full" } },
  permission: signedIn,
  surfaces: [{ id: "password-form", kind: "page", href: "/settings/security" }],
  handler: async () => ({ sessionsRevoked: 0 }), // Demo app: replace with a real auth service.
})

export const capabilities = [profile, updateProfile, notifications, updateNotifications, changePassword]
