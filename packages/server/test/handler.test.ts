import { defineAction, defineQuery, RouteError } from "@route-sdk/core"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createRouteHandler, MANIFEST_PATH } from "../src/index.ts"

const ORIGIN = "https://shop.test"

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the signed-in user's password and revoke other sessions.",
  input: z.object({ current: z.string(), next: z.string().min(12) }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  permission: ({ principal }) => principal.authenticated,
  surfaces: [{ id: "password-form", kind: "page", href: "/settings/security#password" }],
  handler: () => ({ sessionsRevoked: 3 }),
})

const profile = defineQuery({
  id: "account.profile",
  description: "Read the signed-in user's profile.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: (_input, { principal }) => ({ userId: principal.userId }),
})

let counter = 0
const addToCart = defineAction({
  id: "cart.add-item",
  description: "Add an item to the cart.",
  input: z.object({ sku: z.string() }),
  owner: "shared",
  permission: () => true,
  handler: ({ sku }) => {
    if (sku === "missing") throw new RouteError("out_of_stock", "That item is out of stock.", 409)
    if (sku === "boom") throw new Error("database password is hunter2")
    return { line: ++counter }
  },
})

const deleteAccount = defineAction({
  id: "account.delete",
  description: "Delete the account.",
  input: z.object({}),
  owner: "shared",
  confirm: true,
  irreversible: true,
  permission: ({ principal }) => principal.authenticated,
  handler: () => ({ deleted: true }),
})

const reindex = defineAction({
  id: "internal.reindex",
  description: "Rebuild the search index.",
  input: z.object({}),
  owner: "system",
  permission: () => true,
  handler: () => null,
})

const banUser = defineAction({
  id: "admin.ban-user",
  description: "Ban a user.",
  input: z.object({ userId: z.string() }),
  owner: "shared",
  listed: false,
  permission: ({ principal }) => principal.userId === "admin",
  handler: () => ({ banned: true }),
})

const onError = vi.fn()
const handler = createRouteHandler({
  capabilities: [changePassword, profile, addToCart, deleteAccount, reindex, banUser],
  context: (request) => ({
    principal: request.headers.has("cookie")
      ? { authenticated: true, userId: /user=(\w+)/.exec(request.headers.get("cookie") ?? "")?.[1] ?? "u1" }
      : { authenticated: false },
    ctx: {},
  }),
  onError,
})

function post(
  path: string,
  body: unknown,
  init: { actor?: string | null; origin?: string | null; signedIn?: boolean } = {},
) {
  const headers = new Headers({ "content-type": "application/json" })
  if (init.actor !== null) headers.set("route-actor", init.actor ?? "agent")
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN)
  if (init.signedIn !== false) headers.set("cookie", "session=1")
  return handler(new Request(`${ORIGIN}${path}`, { method: "POST", headers, body: JSON.stringify(body) }))
}

async function read(response: Response | undefined) {
  expect(response).toBeDefined()
  return { status: response!.status, body: await response!.json() }
}

describe("routing", () => {
  it("falls through for paths it does not own", async () => {
    expect(await handler(new Request(`${ORIGIN}/products`))).toBeUndefined()
    expect(handler.matches("/_route/act")).toBe(true)
    expect(handler.matches("/_routes")).toBe(false)
  })

  it("rejects wrong methods", async () => {
    const { status } = await read(await handler(new Request(`${ORIGIN}/_route/act`)))
    expect(status).toBe(405)
  })
})

describe("manifest", () => {
  it("is served at manifestPath, for an app under a path prefix", async () => {
    const prefixed = createRouteHandler({
      capabilities: [],
      basePath: "/app/_route",
      manifestPath: "/app/.well-known/agent-capabilities.json",
    })
    expect(prefixed.matches("/app/.well-known/agent-capabilities.json")).toBe(true)
    expect(prefixed.matches(MANIFEST_PATH)).toBe(false)
    const response = await prefixed(new Request(`${ORIGIN}/app/.well-known/agent-capabilities.json`))
    expect((await response!.json()).manifest).toBe("route-sdk/2")
    expect(await prefixed(new Request(`${ORIGIN}${MANIFEST_PATH}`))).toBeUndefined()
  })

  it("is public, cacheable, and lists JSON Schema inputs and secret fields", async () => {
    const response = await handler(new Request(`${ORIGIN}${MANIFEST_PATH}`))
    expect(response!.headers.get("cache-control")).toContain("public")
    const manifest = await response!.json()

    expect(manifest.manifest).toBe("route-sdk/2")
    const entry = manifest.capabilities.find((c: { id: string }) => c.id === "account.change-password")
    expect(entry).toMatchObject({
      kind: "action",
      owner: "user",
      version: 1,
      secretFields: ["current", "next"],
      surfaces: [{ id: "password-form", kind: "page" }],
    })
    expect(entry.inputSchema).toMatchObject({ type: "object", required: ["current", "next"] })
  })

  it("omits system-owned capabilities", async () => {
    const manifest = await (await handler(new Request(`${ORIGIN}${MANIFEST_PATH}`)))!.json()
    expect(manifest.capabilities.map((c: { id: string }) => c.id)).not.toContain("internal.reindex")
  })

  it("rejects duplicate capability ids", () => {
    expect(() => createRouteHandler({ capabilities: [profile, profile] })).toThrow(/Duplicate/)
  })
})

describe("drafts", () => {
  it("leaves a draft out of the manifest, discovery and calls, and says so once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const draft = defineAction({
      id: "account.export",
      description: "Export the account.",
      input: z.object({}),
      owner: "shared",
      draft: true,
      permission: () => true,
      handler: () => ({ exported: true }),
    })
    const withDraft = createRouteHandler({ capabilities: [profile, draft] })
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("account.export"))
    warn.mockRestore()

    const manifest = await (await withDraft(new Request(`${ORIGIN}${MANIFEST_PATH}`)))!.json()
    expect(manifest.capabilities.map((c: { id: string }) => c.id)).toEqual(["account.profile"])
    const found = await read(await withDraft(new Request(`${ORIGIN}/_route/capabilities?q=export`)))
    expect(found.body.capabilities).toEqual([])
    const called = await withDraft(
      new Request(`${ORIGIN}/_route/act`, {
        method: "POST",
        headers: { "content-type": "application/json", "route-actor": "user", origin: ORIGIN },
        body: JSON.stringify({ capability: "account.export", input: {} }),
      }),
    )
    expect(called?.status).toBe(404)
  })
})

describe("discovery", () => {
  it("filters by text and reports availability per actor", async () => {
    const headers = { cookie: "session=1", "route-actor": "agent" }
    const { body } = await read(await handler(new Request(`${ORIGIN}/_route/capabilities?q=password`, { headers })))
    expect(body.capabilities).toHaveLength(1)
    expect(body.capabilities[0]).toMatchObject({ id: "account.change-password", available: true, mode: "handoff" })
  })

  it("shows an unlisted capability only to callers who may use it", async () => {
    const find = async (cookie?: string) => {
      const headers = { "route-actor": "user", ...(cookie ? { cookie } : {}) }
      const { body } = await read(await handler(new Request(`${ORIGIN}/_route/capabilities?q=ban`, { headers })))
      return body.capabilities.map((c: { id: string }) => c.id)
    }
    expect(await find()).toEqual([])
    expect(await find("session=1")).toEqual([])
    expect(await find("user=admin")).toEqual(["admin.ban-user"])
    const manifest = await (await handler(new Request(`${ORIGIN}/.well-known/agent-capabilities.json`)))!.json()
    expect(JSON.stringify(manifest)).not.toContain("admin.ban-user")
  })

  it("marks capabilities unavailable without permission", async () => {
    const { body } = await read(await handler(new Request(`${ORIGIN}/_route/capabilities?q=profile`)))
    expect(body.capabilities[0]).toMatchObject({ id: "account.profile", available: false, reason: "permission" })
  })
})

describe("act", () => {
  it("hands user-owned actions to a human when an agent calls them, without running them", async () => {
    const { status, body } = await read(await post("/_route/act", { capability: "account.change-password" }))
    expect(status).toBe(202)
    expect(body).toEqual({
      status: "handoff",
      reason: "user-owned",
      capability: "account.change-password",
      surfaces: [{ id: "password-form", kind: "page", href: "/settings/security#password" }],
    })
  })

  it("runs user-owned actions for the user", async () => {
    const input = { current: "old-password", next: "a-much-longer-password" }
    const { status, body } = await read(
      await post("/_route/act", { capability: "account.change-password", input }, { actor: "user" }),
    )
    expect(status).toBe(200)
    expect(body).toEqual({ status: "ok", output: { sessionsRevoked: 3 } })
  })

  it("hands confirm actions to a human when an agent calls them", async () => {
    const { status, body } = await read(await post("/_route/act", { capability: "account.delete" }))
    expect(status).toBe(202)
    expect(body.reason).toBe("confirm")
  })

  it("returns validation issues without echoing submitted values", async () => {
    const input = { current: "old-password", next: "tiny-pw" }
    const response = await post("/_route/act", { capability: "account.change-password", input }, { actor: "user" })
    const text = await response!.text()
    expect(response!.status).toBe(422)
    expect(text).not.toContain("tiny-pw")
    expect(JSON.parse(text).error.issues[0].path).toEqual(["next"])
  })

  it("enforces permission before ownership", async () => {
    const { status, body } = await read(
      await post("/_route/act", { capability: "account.change-password" }, { signedIn: false }),
    )
    expect(status).toBe(403)
    expect(body.error.code).toBe("forbidden")
  })

  it("never exposes system-owned capabilities", async () => {
    const { status } = await read(await post("/_route/act", { capability: "internal.reindex" }))
    expect(status).toBe(404)
  })

  it("does not run queries through /act or actions through /query", async () => {
    expect((await post("/_route/act", { capability: "account.profile" }))!.status).toBe(404)
    expect((await post("/_route/query", { capability: "cart.add-item" }))!.status).toBe(404)
  })

  it("runs shared queries for agents", async () => {
    const { body } = await read(await post("/_route/query", { capability: "account.profile" }))
    expect(body).toEqual({ status: "ok", output: { userId: "u1" } })
  })

  it("maps RouteError to its status and hides unexpected errors", async () => {
    const expected = await read(await post("/_route/act", { capability: "cart.add-item", input: { sku: "missing" } }))
    expect(expected).toMatchObject({ status: 409, body: { error: { code: "out_of_stock" } } })

    const response = await post("/_route/act", { capability: "cart.add-item", input: { sku: "boom" } })
    const text = await response!.text()
    expect(response!.status).toBe(500)
    expect(text).not.toContain("hunter2")
    expect(onError).toHaveBeenCalledOnce()
  })
})

describe("request safety", () => {
  it("rejects cross-origin requests", async () => {
    const { status, body } = await read(
      await post("/_route/act", { capability: "cart.add-item" }, { origin: "https://evil.test" }),
    )
    expect(status).toBe(403)
    expect(body.error.code).toBe("cross_origin")
  })

  it("accepts same-origin fetch metadata when Origin is missing", async () => {
    const request = new Request(`${ORIGIN}/_route/act`, {
      method: "POST",
      headers: { "content-type": "application/json", "route-actor": "agent", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ capability: "cart.add-item", input: { sku: "a" } }),
    })
    expect((await handler(request))!.status).toBe(200)
  })

  it("requires JSON and an actor header", async () => {
    const form = await handler(
      new Request(`${ORIGIN}/_route/act`, {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "text/plain" },
        body: "{}",
      }),
    )
    expect(form!.status).toBe(415)
    expect((await post("/_route/act", { capability: "cart.add-item" }, { actor: null }))!.status).toBe(400)
  })

  it("replays idempotent actions and rejects key reuse across capabilities", async () => {
    const call = () => post("/_route/act", { capability: "cart.add-item", input: { sku: "a" }, idempotencyKey: "k1" })
    const [first, second] = await Promise.all([call(), call()])
    expect(await first!.json()).toEqual(await second!.json())

    const reuse = await post("/_route/act", { capability: "account.delete", idempotencyKey: "k1" })
    expect(reuse!.status).toBe(409)
  })
})

describe("in production without grants", () => {
  const start =
    (options: { grants?: false } = {}, capabilities = [changePassword, addToCart]) =>
    () =>
      createRouteHandler({ capabilities, ...options })

  it("refuses to start while an action needs the person", () => {
    vi.stubEnv("NODE_ENV", "production")
    try {
      expect(start()).toThrow(/"account.change-password" needs the person.*grants: false/)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("starts with grants: false, with only shared actions, or outside production", () => {
    vi.stubEnv("NODE_ENV", "production")
    try {
      expect(start({ grants: false })).not.toThrow()
      expect(start({}, [addToCart])).not.toThrow()
    } finally {
      vi.unstubAllEnvs()
    }
    expect(start()).not.toThrow()
  })
})
