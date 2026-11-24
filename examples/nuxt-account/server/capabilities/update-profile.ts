import { defineAction, type HandlerContext } from "@route-sdk/core"
import { z } from "zod"
import type { DemoContext } from "../utils/account-store"

// Shared: the agent may do this on the user's behalf, in one call, without opening any page.
export default defineAction({
  id: "account.update-profile",
  description: "Change the signed-in user's display name or timezone.",
  input: z.object({
    name: z.string().trim().min(1).max(60).optional(),
    timezone: z.string().min(1).optional(),
  }),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "profile-form", kind: "page", href: "/settings/profile" }],
  handler: (input, { ctx }: HandlerContext<DemoContext>) => {
    Object.assign(ctx.account.profile, Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)))
    return { ...ctx.account.profile }
  },
})
