import { defineQuery } from "@route-sdk/core"
import { z } from "zod"
import { account } from "../utils/account-store"

export default defineQuery({
  id: "account.profile",
  description: "Read the signed-in user's profile: display name, email and timezone.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "profile-form", kind: "page", href: "/settings/profile" }],
  handler: (_input, { principal }) => ({ userId: principal.userId, ...account.profile }),
})
