import { defineWorkflow } from "@route-sdk/core"
import { z } from "zod"
import changePassword from "./change-password"
import profile from "./profile"

// A workflow an agent can start for a person who thinks their password leaked. The password step is theirs alone.
export default defineWorkflow({
  id: "account.recover",
  title: "Recover the account",
  description:
    "Recover the account after a leaked password: the person changes their password, then you learn how many other sessions were signed out.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  async run(_input, wf) {
    const { email } = await wf.query(profile, {})
    const { sessionsRevoked } = await wf.handoff(changePassword)
    return { email, sessionsRevoked }
  },
})
