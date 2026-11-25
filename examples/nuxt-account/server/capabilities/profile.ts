import { defineQuery, type HandlerContext } from "@route-sdk/core"
import { z } from "zod"
import type { DemoContext } from "../utils/account-store"

export default defineQuery({
  id: "account.profile",
  description: "Read the signed-in user's profile: display name, email and timezone.",
  input: z.object({}),
  owner: "shared",
  // The home page greets the user by name, and stays current when an agent renames them.
  live: true,
  invalidatedBy: ["account.update-profile"],
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "profile-form", kind: "page", href: "/settings/profile" }],
  handler: (_input, { principal, ctx }: HandlerContext<DemoContext>) => ({
    userId: principal.userId,
    ...ctx.account.profile,
  }),
})
