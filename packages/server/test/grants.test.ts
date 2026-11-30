import { defineAction, defineQuery, type ProjectedEvent, readProjected } from "@route-sdk/core"
import { createMemoryGrantStore, createMemoryStore } from "@route-sdk/store-memory"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { createRouteHandler, WORKFLOW_HEADER, type GrantOptions } from "../src/index.ts"

const ORIGIN = "https://shop.test"
const HOUR = 60 * 60 * 1000

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ next: z.string() }),
  fields: { next: { secret: true } },
  owner: "user",
  permission: () => true,
  handler: () => ({ sessionsRevoked: 3 }),
})

const rename = defineAction({
  id: "account.rename",
  description: "Rename.",
  input: z.object({ name: z.string() }),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: ({ name }) => ({ name }),
})

const exportData = defineAction({
  id: "billing.export",
  description: "Export invoices.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  handler: () => ({ rows: 2 }),
})

const profile = defineQuery({
  id: "account.profile",
  description: "Profile.",
  input: z.object({}),
  owner: "shared",
  permission: () => true,
  live: true,
  handler: (_input, { principal }) => ({ grant: principal.grant?.id ?? null }),
})

function setup(setupOptions: { principal?: GrantOptions["principal"] } = {}) {
  let clock = Date.parse("2026-06-01T00:00:00.000Z")
  let signedIn = true
  const session = { userId: "u1", sessionId: "s1" }
  const store = createMemoryStore()
  // The store purges by its own clock: give it the test's.
  const grants = createMemoryGrantStore({ now: () => new Date(clock) })
  const handler = createRouteHandler({
    capabilities: [changePassword, rename, exportData, profile],
    context: () => ({ principal: signedIn ? { authenticated: true, ...session } : { authenticated: false }, ctx: {} }),
    store,
    grants: {
      store: grants,
      now: () => new Date(clock),
      ...(setupOptions.principal ? { principal: setupOptions.principal } : {}),
    },
  })

  const request = (path: string, init: { method?: string; actor?: string; headers?: object; body?: object } = {}) =>
    handler(
      new Request(`${ORIGIN}/_route${path}`, {
        method: init.method ?? (init.body ? "POST" : "GET"),
        headers: {
          origin: ORIGIN,
          "route-actor": init.actor ?? "user",
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
        ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      }),
    ) as Promise<Response>

  const ticket = async (capability: string) => {
    const response = await request("/tickets", { body: { capability } })
    expect(response.status).toBe(201)
    return ((await response.json()) as { ticket: string }).ticket
  }

  const approve = async (scopes: string[], ttlMs?: number, binding?: "user") => {
    const response = await request("/grants", {
      headers: { "route-ticket": await ticket("route.grant") },
      body: { agent: { name: "Test agent" }, scopes, ...(ttlMs ? { ttlMs } : {}), ...(binding ? { binding } : {}) },
    })
    expect(response.status).toBe(201)
    return (await response.json()) as { token: string; grant: { id: string; expiresAt: string; scopes: string[] } }
  }

  const act = (capability: string, input: object, options: { actor?: string; headers?: object } = {}) =>
    request("/act", { actor: options.actor ?? "agent", headers: options.headers ?? {}, body: { capability, input } })

  const asAgent = (token: string) => ({ actor: "agent", headers: { "route-grant": token } })

  return {
    handler,
    request,
    ticket,
    approve,
    act,
    asAgent,
    store,
    session,
    tick: (ms: number) => void (clock += ms),
    signOut: () => void (signedIn = false),
  }
}

const errorOf = async (response: Response) => ((await response.json()) as { error: { code: string } }).error

describe("agent calls need a grant", () => {
  it("refuses a call without one, and says how long a grant may last", async () => {
    const { act } = setup()
    const response = await act("account.rename", { name: "Ada" })
    expect(response.status).toBe(401)
    expect(await errorOf(response)).toMatchObject({
      code: "grant_required",
      grant: { defaultTtlMs: 8 * HOUR, maxTtlMs: 30 * 24 * HOUR },
    })
  })

  it("runs a call the grant covers, and records the grant as the actor", async () => {
    const { act, approve, asAgent, store } = setup()
    const { token, grant } = await approve(["account.*"])
    const response = await act("account.rename", { name: "Ada" }, asAgent(token))
    expect(response.status).toBe(200)

    const events: ProjectedEvent[] = []
    for await (const event of readProjected(store, response.headers.get(WORKFLOW_HEADER)!, { audience: "user" })) {
      events.push(event)
    }
    expect(events[0]?.actor).toEqual({ kind: "agent", id: grant.id, onBehalfOf: "u1" })
  })

  it("mints tokens a secret scanner can spot", async () => {
    const { approve } = setup()
    const { token } = await approve(["account.*"])
    expect(token).toMatch(/^rsdk_grant_[\w-]{43}$/)
  })

  it("refuses a capability outside the scope", async () => {
    const { act, approve, asAgent } = setup()
    const { token } = await approve(["account.*"])
    const response = await act("billing.export", {}, asAgent(token))
    expect(response.status).toBe(403)
    expect((await errorOf(response)).code).toBe("grant_scope")
  })

  it("stores * as the capabilities that exist when the person approves", async () => {
    const { approve } = setup()
    const { grant } = await approve(["*", "account.rename"])
    expect(grant.scopes).toEqual(["account.change-password", "account.profile", "account.rename", "billing.export"])
  })

  it("refuses an expired grant", async () => {
    const { act, approve, asAgent, tick } = setup()
    const { token } = await approve(["*"], HOUR)
    tick(HOUR)
    const response = await act("account.rename", { name: "Ada" }, asAgent(token))
    expect(response.status).toBe(401)
    expect((await errorOf(response)).code).toBe("grant_invalid")
  })

  it("refuses a revoked grant, an unknown token, and another session's grant", async () => {
    const { act, approve, asAgent, request, session } = setup()
    const first = await approve(["*"])
    expect((await request(`/grants/${first.grant.id}`, { method: "DELETE", ...asAgent(first.token) })).status).toBe(200)
    expect((await errorOf(await act("account.rename", { name: "A" }, asAgent(first.token)))).code).toBe("grant_invalid")
    expect((await errorOf(await act("account.rename", { name: "A" }, asAgent("made-up")))).code).toBe("grant_invalid")

    const second = await approve(["*"])
    session.sessionId = "s2" // signed out and in again
    expect((await errorOf(await act("account.rename", { name: "A" }, asAgent(second.token)))).code).toBe(
      "grant_invalid",
    )
  })

  it("never adds a permission: a handoff stays a handoff", async () => {
    const { act, approve, asAgent } = setup()
    const { token } = await approve(["*"])
    const response = await act("account.change-password", { next: "x" }, asAgent(token))
    expect(response.status).toBe(202)
  })

  it("can't approve more grants, even with *", async () => {
    const { request, approve, asAgent, ticket } = setup()
    const { token } = await approve(["*"])
    // The bridge's agent: route-actor agent. Grant endpoints answer only the person.
    const minted = await request("/grants", {
      ...asAgent(token),
      body: { agent: { name: "Another agent" }, scopes: ["*"] },
    })
    expect(minted.status).toBe(403)
    expect((await errorOf(minted)).code).toBe("user_only")
    expect((await request("/tickets", { ...asAgent(token), body: { capability: "route.grant" } })).status).toBe(403)
    // route.grant is never a scope.
    const scoped = await request("/grants", {
      headers: { "route-ticket": await ticket("route.grant") },
      body: { agent: { name: "Agent" }, scopes: ["route.grant"] },
    })
    expect(scoped.status).toBe(400)
  })

  it("caps the expiry the person approves", async () => {
    const { approve } = setup()
    const { grant } = await approve(["*"], 365 * 24 * HOUR)
    expect(Date.parse(grant.expiresAt) - Date.parse("2026-06-01T00:00:00.000Z")).toBe(30 * 24 * HOUR)
  })

  it("passes the grant to handlers, and to queries and discovery", async () => {
    const { request, approve, asAgent } = setup()
    const { token, grant } = await approve(["account.*"])
    const query = await request("/query", { ...asAgent(token), body: { capability: "account.profile", input: {} } })
    expect(await query.json()).toEqual({ status: "ok", output: { grant: grant.id } })

    const found = (await (await request("/capabilities", asAgent(token))).json()) as {
      capabilities: { id: string; granted?: boolean }[]
    }
    expect(Object.fromEntries(found.capabilities.map((c) => [c.id, c.granted]))).toEqual({
      "account.change-password": true,
      "account.rename": true,
      "billing.export": false,
      "account.profile": true,
    })
  })

  it("requires a grant for an agent's workflow stream", async () => {
    const { request, approve, asAgent, act } = setup()
    const { token } = await approve(["*"])
    const id = (await act("account.rename", { name: "A" }, asAgent(token))).headers.get(WORKFLOW_HEADER)!
    expect((await request(`/workflows/${id}/events`, { actor: "agent" })).status).toBe(401)
    const stream = await request(`/workflows/${id}/events`, asAgent(token))
    expect(stream.headers.get("content-type")).toContain("text/event-stream")
    await stream.body?.cancel()
  })

  it("reads and continues only workflows its grant covers", async () => {
    const { request, approve, asAgent, act } = setup()
    // The person's own export: a workflow the agent's grant doesn't cover.
    const exported = await act("billing.export", {}, { actor: "user" })
    const id = exported.headers.get(WORKFLOW_HEADER)!
    const { token } = await approve(["account.*"])

    const read = await request(`/workflows/${id}/events`, asAgent(token))
    expect(read.status).toBe(403)
    expect((await errorOf(read)).code).toBe("grant_scope")

    const continued = await request("/act", {
      ...asAgent(token),
      body: { capability: "account.rename", input: { name: "A" }, workflowId: id },
    })
    expect(continued.status).toBe(403)
    expect((await errorOf(continued)).code).toBe("grant_scope")
  })
})

describe("a person's call an agent couldn't make needs a ticket", () => {
  it("refuses a user-owned action without one", async () => {
    const { act } = setup()
    const response = await act("account.change-password", { next: "x" }, { actor: "user" })
    expect(response.status).toBe(403)
    expect((await errorOf(response)).code).toBe("ticket_required")
  })

  it("runs it with a ticket for that capability, once", async () => {
    const { act, ticket } = setup()
    const headers = { "route-ticket": await ticket("account.change-password") }
    expect((await act("account.change-password", { next: "x" }, { actor: "user", headers })).status).toBe(200)
    expect((await act("account.change-password", { next: "x" }, { actor: "user", headers })).status).toBe(403)
  })

  it("refuses a ticket for another capability, or an expired one", async () => {
    const { act, ticket, tick } = setup()
    const other = { "route-ticket": await ticket("account.rename") }
    expect((await act("account.change-password", { next: "x" }, { actor: "user", headers: other })).status).toBe(403)

    const late = { "route-ticket": await ticket("account.change-password") }
    tick(2 * 60 * 1000)
    expect((await act("account.change-password", { next: "x" }, { actor: "user", headers: late })).status).toBe(403)
  })

  it("lets a person's call to a shared action through without one", async () => {
    const { act } = setup()
    expect((await act("account.rename", { name: "Ada" }, { actor: "user" })).status).toBe(200)
  })
})

describe("grant endpoints", () => {
  it("approves only with a ticket, and only as the person", async () => {
    const { request, ticket } = setup()
    const body = { agent: { name: "A" }, scopes: ["*"] }
    expect((await errorOf(await request("/grants", { body }))).code).toBe("ticket_required")
    expect(
      (await errorOf(await request("/tickets", { actor: "agent", body: { capability: "route.grant" } }))).code,
    ).toBe("user_only")
    const asAgent = await request("/grants", {
      actor: "agent",
      headers: { "route-ticket": await ticket("route.grant") },
      body,
    })
    expect((await errorOf(asAgent)).code).toBe("user_only")
  })

  it("refuses scopes that are malformed or match nothing", async () => {
    const { request, ticket } = setup()
    for (const scopes of [[], ["Account.*"], ["shipping.*"], "*"]) {
      const response = await request("/grants", {
        headers: { "route-ticket": await ticket("route.grant") },
        body: { agent: { name: "A" }, scopes },
      })
      expect((await errorOf(response)).code).toBe("invalid_scopes")
    }
  })

  it("lists the user's active grants without tokens, and revokes them", async () => {
    const { request, approve } = setup()
    const { grant } = await approve(["account.*"])
    const listed = (await (await request("/grants")).json()) as { grants: Record<string, unknown>[] }
    expect(listed.grants).toEqual([
      {
        id: grant.id,
        agent: { name: "Test agent" },
        scopes: ["account.*"],
        createdAt: "2026-06-01T00:00:00.000Z",
        expiresAt: grant.expiresAt,
        current: true,
        binding: "session",
      },
    ])
    expect(JSON.stringify(listed)).not.toMatch(/token|sessionId|"s1"/i)
    expect((await request("/grants", { actor: "agent" })).status).toBe(403)

    expect((await request(`/grants/${grant.id}`, { method: "DELETE" })).status).toBe(200)
    expect((await request(`/grants/${grant.id}`, { method: "DELETE" })).status).toBe(200)
    expect((await request("/grants/grant_unknown", { method: "DELETE" })).status).toBe(404)
    expect(((await (await request("/grants")).json()) as { grants: unknown[] }).grants).toEqual([])
  })

  it("refuses to mint without a session", async () => {
    const { request, ticket, session } = setup()
    const headers = { "route-ticket": await ticket("route.grant") }
    session.sessionId = undefined as unknown as string
    const response = await request("/grants", { headers, body: { agent: { name: "A" }, scopes: ["*"] } })
    expect((await errorOf(response)).code).toBe("no_session")
  })

  it("is off without the grants option", async () => {
    const handler = createRouteHandler({ capabilities: [rename] })
    const response = (await handler(
      new Request(`${ORIGIN}/_route/grants`, { headers: { origin: ORIGIN, "route-actor": "user" } }),
    )) as Response
    expect(response.status).toBe(404)
  })
})

describe("user-bound grants", () => {
  it("are off unless the app says who a grant runs as", async () => {
    const { request, ticket } = setup()
    const response = await request("/grants", {
      headers: { "route-ticket": await ticket("route.grant") },
      body: { agent: { name: "Claude" }, scopes: ["account.*"], binding: "user" },
    })
    expect(response.status).toBe(400)
    expect((await errorOf(response)).code).toBe("binding_unavailable")
  })

  it("run without the session, as the principal the app gives for the grant", async () => {
    const seen: string[] = []
    const { approve, act, asAgent, request, signOut } = setup({
      principal: (grant) => {
        seen.push(grant.userId)
        return { authenticated: true, userId: grant.userId }
      },
    })
    const { token, grant } = await approve(["account.*"], undefined, "user")
    const listed = (await (await request("/grants")).json()) as { grants: { binding: string; current: boolean }[] }
    expect(listed.grants).toMatchObject([{ binding: "user", current: false }])

    signOut()
    const response = await request("/query", { ...asAgent(token), body: { capability: "account.profile", input: {} } })
    expect(await response.json()).toEqual({ status: "ok", output: { grant: grant.id } })
    expect((await act("account.rename", { name: "Ada" }, asAgent(token))).status).toBe(200)
    expect((await act("billing.export", {}, asAgent(token))).status).toBe(403)
    expect(seen.every((id) => id === "u1")).toBe(true)

    const discovered = (await (await request("/capabilities", asAgent(token))).json()) as {
      capabilities: { id: string; available: boolean; granted?: boolean }[]
    }
    expect(discovered.capabilities.find((c) => c.id === "account.rename")).toMatchObject({
      available: true,
      granted: true,
    })
  })

  it("end when the app no longer knows the user, or on revoke", async () => {
    let known = true
    const { approve, act, asAgent, request } = setup({
      principal: (grant) => (known ? { authenticated: true, userId: grant.userId } : null),
    })
    const { token, grant } = await approve(["account.*"], undefined, "user")
    known = false
    expect((await errorOf(await act("account.rename", { name: "Ada" }, asAgent(token)))).code).toBe("grant_invalid")
    known = true
    await request(`/grants/${grant.id}`, { method: "DELETE" })
    expect((await errorOf(await act("account.rename", { name: "Ada" }, asAgent(token)))).code).toBe("grant_invalid")
  })

  it("refuse a principal for another user than the grant's", async () => {
    const { approve, act, asAgent } = setup({ principal: () => ({ authenticated: true, userId: "u2" }) })
    const { token } = await approve(["account.*"], undefined, "user")
    expect((await errorOf(await act("account.rename", { name: "Ada" }, asAgent(token)))).code).toBe("grant_invalid")
  })
})

describe("revoking all of a user's grants", () => {
  it("revokes every active grant, in every binding, and ends their streams at once", async () => {
    const { handler, approve, act, request, asAgent } = setup({
      principal: (grant) => ({ authenticated: true, userId: grant.userId }),
    })
    const inPage = await approve(["*"])
    const outside = await approve(["account.*"], undefined, "user")
    const id = (await act("account.change-password", { next: "b" }, asAgent(inPage.token))).headers.get(
      WORKFLOW_HEADER,
    )!
    const stream = await request(`/workflows/${id}/events`, asAgent(inPage.token))

    const revoked = await handler.revokeGrants("u1")

    expect(revoked.toSorted()).toEqual([inPage.grant.id, outside.grant.id].toSorted())
    expect(await stream.text()).toContain("grant_invalid")
    expect((await errorOf(await act("account.rename", { name: "Ada" }, asAgent(outside.token)))).code).toBe(
      "grant_invalid",
    )
    expect(await handler.revokeGrants("u1")).toEqual([])
  })

  it("needs grants", async () => {
    await expect(createRouteHandler({ capabilities: [] }).revokeGrants("u1")).rejects.toThrow(/grants/)
  })
})

describe("revoking as an agent", () => {
  it("revokes only the grant the agent holds, never another agent's", async () => {
    const { approve, request, asAgent, act } = setup({
      principal: (grant) => ({ authenticated: true, userId: grant.userId }),
    })
    const mine = await approve(["account.*"])
    const other = await approve(["account.*"], undefined, "user")
    // An in-page agent shares the person's cookie, but not the other agent's grant.
    const noGrant = await request(`/grants/${other.grant.id}`, { method: "DELETE", actor: "agent" })
    expect(noGrant.status).toBe(401)
    expect((await errorOf(noGrant)).code).toBe("grant_required")
    const wrongGrant = await request(`/grants/${other.grant.id}`, { method: "DELETE", ...asAgent(mine.token) })
    expect(wrongGrant.status).toBe(403)
    expect((await errorOf(wrongGrant)).code).toBe("grant_not_held")
    expect((await act("account.rename", { name: "Ada" }, asAgent(other.token))).status).toBe(200)
  })

  it("lets an agent without the cookie give back its own user-bound grant", async () => {
    const { approve, request, asAgent, act, signOut } = setup({
      principal: (grant) => ({ authenticated: true, userId: grant.userId }),
    })
    const { token, grant } = await approve(["account.*"], undefined, "user")
    signOut()
    expect((await request(`/grants/${grant.id}`, { method: "DELETE", ...asAgent(token) })).status).toBe(200)
    expect((await errorOf(await act("account.rename", { name: "Ada" }, asAgent(token)))).code).toBe("grant_invalid")
  })
})

describe("an agent's workflow stream", () => {
  it("ends when the grant is revoked, before sending anything new", async () => {
    const { request, approve, asAgent, act, ticket } = setup()
    const { token, grant } = await approve(["*"])
    const started = await act("account.change-password", { current: "a", next: "b" }, asAgent(token))
    expect(started.status).toBe(202)
    const id = started.headers.get(WORKFLOW_HEADER)!

    const stream = await request(`/workflows/${id}/events`, asAgent(token))
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
    let text = ""
    while (!text.includes("event: ready")) text += (await reader.read()).value ?? ""

    await request(`/grants/${grant.id}`, { method: "DELETE" })
    const done = await act(
      "account.change-password",
      { current: "a", next: "b" },
      { actor: "user", headers: { "route-ticket": await ticket("account.change-password") } },
    )
    expect(done.status).toBe(200)

    let rest = ""
    let ended: "closed" | "timeout" | undefined
    while (!ended) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 200)),
      ])
      if (chunk === "timeout") ended = "timeout"
      else if (chunk.done) ended = "closed"
      else rest += chunk.value
    }
    expect(ended).toBe("closed")
    expect(rest).not.toContain("handoff.completed")
    expect(rest).toContain("grant_invalid")
  })

  it("ends at once when the grant is revoked through the server, with no new event", async () => {
    const { request, approve, asAgent, act } = setup()
    const { token, grant } = await approve(["*"])
    const id = (await act("account.change-password", { next: "b" }, asAgent(token))).headers.get(WORKFLOW_HEADER)!
    const stream = await request(`/workflows/${id}/events`, asAgent(token))
    await request(`/grants/${grant.id}`, { method: "DELETE" })
    const text = await stream.text()
    expect(text).toContain("event: ready")
    expect(text).toContain("event: error")
    expect(text).toContain("grant_invalid")
  })

  it("ends at the next event once the person's session is gone", async () => {
    const { request, approve, asAgent, act, ticket, session } = setup()
    const { token } = await approve(["*"])
    const id = (await act("account.change-password", { next: "b" }, asAgent(token))).headers.get(WORKFLOW_HEADER)!
    const stream = await request(`/workflows/${id}/events`, asAgent(token))
    session.sessionId = "s2" // signed out and in again: the session-bound grant no longer applies
    const done = await request("/act", {
      headers: { "route-ticket": await ticket("account.change-password") },
      body: { capability: "account.change-password", input: { next: "b" }, workflowId: id },
    })
    expect(done.status).toBe(200)
    const text = await stream.text()
    expect(text).toContain("event: ready")
    expect(text).not.toContain("handoff.completed")
    expect(text).toContain("grant_invalid")
  })
})

describe("a live query under a grant", () => {
  it("ends at once when the grant is revoked", async () => {
    const { request, approve, asAgent } = setup()
    const { token, grant } = await approve(["*"])
    const stream = await request("/live/account.profile", { ...asAgent(token), method: "POST", body: { input: {} } })
    expect(stream.status).toBe(200)
    await request(`/grants/${grant.id}`, { method: "DELETE" })
    const text = await stream.text()
    expect(text).toContain("event: result")
    expect(text).toContain("grant_invalid")
  })
})
