// The live demo's scenarios, against the app's real capabilities and its server handler, through @route-sdk/test.
// The UI side of each (forms, redaction in the page) is covered by the component tests next to this file.
import { createRouteTest } from "@route-sdk/test"
import { describe, expect } from "vitest"
import changePassword from "../server/capabilities/change-password"
import notifications from "../server/capabilities/notifications"
import profile from "../server/capabilities/profile"
import recoverAccount from "../server/capabilities/recover-account"
import updateNotifications from "../server/capabilities/update-notifications"
import updateProfile from "../server/capabilities/update-profile"
import { accountFor } from "../server/utils/account-store"

const capabilities = [changePassword, notifications, profile, recoverAccount, updateNotifications, updateProfile]

// As the app runs: grants on, each test with a fresh demo account.
const defineTest = createRouteTest({ capabilities, ctx: () => ({ account: accountFor(undefined) }), grants: true })

const SECRET = "n3w-Secret-horse!"

describe("what the agent does in one call", () => {
  defineTest("What's my email?", async ({ agent }) => {
    expect(await agent.discover("profile")).toContainEqual(expect.objectContaining({ id: "account.profile" }))
    expect(await agent.query({ capability: "account.profile" })).toMatchObject({
      status: "ok",
      output: { email: "demo@example.com" },
    })
    // It asked the person first, for this one capability.
    expect(agent.grant?.scopes).toEqual(["account.profile"])
  })

  defineTest("Rename me to Ada", async ({ agent, store }) => {
    const result = await agent.act({ capability: "account.update-profile", input: { name: "Ada" } })
    expect(result).toMatchObject({ status: "ok", output: { name: "Ada" } })
    expect(await agent.query({ capability: "account.profile" })).toMatchObject({ output: { name: "Ada" } })
    await expect(store.read(result.workflowId ?? "", "user")).toContainEvent({
      type: "action.completed",
      actor: expect.objectContaining({ kind: "agent", onBehalfOf: "test-user" }),
    })
  })
})

describe("what the agent hands to the person", () => {
  defineTest("Turn off security alerts and send me a daily digest", async ({ agent, user }) => {
    const input = { securityAlerts: false, productUpdates: false, digest: "daily" }
    const result = await agent.act({ capability: "account.update-notifications", input })
    expect(result).toMatchObject({ status: "handoff", reason: "confirm" })

    // Nothing changed until the person saved.
    expect(await agent.query({ capability: "account.notifications" })).toMatchObject({
      output: { securityAlerts: true },
    })
    await user.complete(result.workflowId ?? "", input)
    expect(await agent.query({ capability: "account.notifications" })).toMatchObject({ output: input })
  })

  defineTest("Change my password", async ({ agent, user, store }) => {
    const result = await agent.act({ capability: "account.change-password" })
    expect(result).toMatchObject({ status: "handoff", reason: "user-owned" })
    const workflowId = result.workflowId ?? ""

    await user.complete(workflowId, { current: "old-password", next: SECRET })
    expect(await agent.resume({ workflowId })).toMatchObject({ status: "completed", output: { sessionsRevoked: 0 } })

    // The password is the person's alone: no audience's history holds it.
    for (const audience of ["agent", "user", "system"] as const) {
      await expect(store.read(workflowId, audience)).not.toContainValue(SECRET)
    }
  })

  defineTest("I think my password leaked", async ({ agent, user, store }) => {
    const started = await agent.act({ capability: "account.recover" })
    expect(started.status).toBe("handoff")
    const workflowId = started.workflowId ?? ""
    expect(await agent.resume({ workflowId })).toMatchObject({
      status: "waiting",
      waitingOn: [{ capability: "account.change-password" }],
    })

    await user.complete(workflowId, { current: "old-password", next: SECRET })
    expect(await agent.resume({ workflowId })).toMatchObject({
      status: "completed",
      output: { email: "demo@example.com", sessionsRevoked: 0 },
    })
    await expect(store.read(workflowId)).toContainEvent("workflow.completed")
    await expect(store.read(workflowId)).not.toContainValue(SECRET)
  })
})

describe("what the agent can't do", () => {
  defineTest("claim to be the person to skip a handoff", async ({ harness }) => {
    const response = await harness.request("/_route/act", {
      actor: "user",
      body: { capability: "account.change-password", input: { current: "x", next: SECRET } },
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: "ticket_required" } })
  })

  defineTest("act after the person revoked its grant", async ({ agent, user }) => {
    await agent.query({ capability: "account.profile" })
    const id = agent.grant?.id ?? ""
    expect(await user.revoke(id)).toBe(true)

    // The agent's next call asks again: here, the same simulated person approves.
    expect((await agent.query({ capability: "account.profile" })).status).toBe("ok")
    expect(agent.grant?.id).not.toBe(id)
  })

  defineTest("replay the leaked-password workflow against the current code", async ({ agent, user, store, replay }) => {
    const { workflowId = "" } = await agent.act({ capability: "account.recover" })
    await user.complete(workflowId, { current: "old-password", next: SECRET })

    // In a fresh harness: the same calls must record the same history.
    const result = await replay(await store.read(workflowId, "system"), {
      secrets: { "account.change-password": { current: "old-password", next: SECRET } },
    })
    // A replay runs in a fresh store, under a workflow id of its own.
    expect(result.workflowId).not.toBe(workflowId)
    expect(result.differences).toEqual([])
  })
})
