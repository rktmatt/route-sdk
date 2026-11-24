import { defineQuery } from "@route-sdk/core"
import { z } from "zod"
import { account } from "../utils/account-store"

export default defineQuery({
  id: "account.notifications",
  description: "Read which email notifications the signed-in user receives.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "notifications-form", kind: "page", href: "/settings/notifications" }],
  handler: () => ({ ...account.notifications }),
})
