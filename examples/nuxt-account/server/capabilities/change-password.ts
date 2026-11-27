import { defineAction } from "@route-sdk/core"
import { z } from "zod"

export default defineAction({
  id: "account.change-password",
  description: "Change the signed-in user's password and revoke other sessions.",
  input: z.object({ current: z.string(), next: z.string().min(12) }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  // A count, not a secret: the agent may read it back after the handoff (closed by default for user-owned).
  outputPolicy: { visibility: { agent: "full" } },
  permission: ({ principal }) => principal.authenticated,
  surfaces: [
    { id: "password-form", kind: "page", href: "/settings/security#password" },
    { id: "password-form", kind: "modal" },
  ],
  handler: async () => {
    // Demo app: replace with a real auth service.
    return { sessionsRevoked: 0 }
  },
})
