import { defineAction, defineQuery, MANIFEST_PATH } from "@route-sdk/core"
import { Hono } from "hono"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { createRouteMiddleware } from "../src/index.ts"

const ORIGIN = "http://shop.test"

const profile = defineQuery({
  id: "account.profile",
  description: "Read the profile.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: (_input, { principal }) => ({ userId: principal.userId }),
})

const rename = defineAction({
  id: "account.rename",
  description: "Rename the account.",
  input: z.object({ name: z.string() }),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: ({ name }) => ({ name }),
})

function app() {
  const hono = new Hono<{ Variables: { user?: string } }>()
  // An app's own auth middleware, ahead of Route SDK's.
  hono.use(async (c, next) => {
    const user = c.req.header("cookie")?.match(/user=(\w+)/)?.[1]
    if (user) c.set("user", user)
    await next()
  })
  hono.use(
    createRouteMiddleware({
      capabilities: [profile, rename],
      context: (c) => {
        const user = c.get("user") as string | undefined
        return { principal: user ? { authenticated: true, userId: user } : { authenticated: false }, ctx: {} }
      },
    }),
  )
  hono.get("/", (c) => c.text("home"))
  return hono
}

const call = (path: string, body: unknown, cookie?: string) =>
  app().request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      "route-actor": "user",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  })

describe("createRouteMiddleware", () => {
  it("serves the manifest and passes other routes on", async () => {
    const manifest = await (await app().request(`${ORIGIN}${MANIFEST_PATH}`)).json()
    expect(manifest.capabilities.map((c: { id: string }) => c.id)).toEqual(["account.profile", "account.rename"])
    expect(await (await app().request(`${ORIGIN}/`)).text()).toBe("home")
    expect((await app().request(`${ORIGIN}/nope`)).status).toBe(404)
  })

  it("resolves the principal from what earlier middleware set", async () => {
    const response = await call("/_route/query", { capability: "account.profile", input: {} }, "user=ada")
    expect(await response.json()).toEqual({ status: "ok", output: { userId: "ada" } })
    expect((await call("/_route/query", { capability: "account.profile", input: {} })).status).toBe(403)
  })

  it("runs actions with the handler's checks", async () => {
    const done = await call("/_route/act", { capability: "account.rename", input: { name: "Lin" } }, "user=ada")
    expect(await done.json()).toEqual({ status: "ok", output: { name: "Lin" } })
    const foreign = await app().request(`${ORIGIN}/_route/act`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://evil.test", cookie: "user=ada" },
      body: JSON.stringify({ capability: "account.rename", input: { name: "x" } }),
    })
    expect(foreign.status).toBe(403)
  })
})
