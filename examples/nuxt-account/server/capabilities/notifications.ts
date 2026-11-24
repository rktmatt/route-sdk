import { defineQuery, type HandlerContext } from "@route-sdk/core"
import { z } from "zod"
import type { DemoContext } from "../utils/account-store"

export default defineQuery({
  id: "account.notifications",
  description: "Read which email notifications the signed-in user receives.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "notifications-form", kind: "page", href: "/settings/notifications" }],
  handler: (_input, { ctx }: HandlerContext<DemoContext>) => ({ ...ctx.account.notifications }),
})
