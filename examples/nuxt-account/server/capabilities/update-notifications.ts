import { defineAction, type HandlerContext } from "@route-sdk/core"
import { z } from "zod"
import type { DemoContext } from "../utils/account-store"

// Shared, but `confirm`: the agent may prepare the form, the user saves it.
export default defineAction({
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
  permission: ({ principal }) => principal.authenticated,
  surfaces: [
    { id: "notifications-form", kind: "page", href: "/settings/notifications" },
    { id: "notifications-form", kind: "modal" },
  ],
  handler: (input, { ctx }: HandlerContext<DemoContext>) => {
    ctx.account.notifications = input
    return { ...ctx.account.notifications }
  },
})
