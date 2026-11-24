import { defineQuery } from "@route-sdk/core"
import { z } from "zod"

export default defineQuery({
  id: "account.profile",
  description: "Read the signed-in user's profile: name, email and security settings.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "profile", kind: "page", href: "/settings/profile" }],
  handler: (_input, { principal }) => ({
    userId: principal.userId,
    name: "Demo User",
    email: "demo@example.com",
    twoFactorEnabled: false,
  }),
})
