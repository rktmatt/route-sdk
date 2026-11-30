import type { ExecutionStore } from "@route-sdk/core"
import { createMemoryStore } from "@route-sdk/store-memory"
import { describe, expect, it, vi } from "vitest"
import { createInspector, isLoopbackAddress, isLoopbackHost, rebuild } from "../src/index.ts"
import { differences } from "../src/compare.ts"
import { recorded, SECRET } from "./fixtures.ts"

const BASE = "http://localhost:3000/_route/inspector"

async function get(inspector: ReturnType<typeof createInspector>, path: string, init: RequestInit = {}) {
  const response = await inspector(new Request(`${BASE}${path}`, init))
  if (!response) throw new Error(`no response for ${path}`)
  return response
}

describe("createInspector", () => {
  it("serves the page with a nonce-only CSP and no caching", async () => {
    const inspector = createInspector({ token: false, store: createMemoryStore() })
    const response = await get(inspector, "")
    expect(response.headers.get("content-type")).toContain("text/html")
    expect(response.headers.get("cache-control")).toBe("no-store")
    const csp = response.headers.get("content-security-policy") ?? ""
    const nonce = /script-src 'nonce-(\w+)'/.exec(csp)?.[1]
    expect(nonce).toBeTruthy()
    expect(csp).toContain("frame-ancestors 'self'")
    expect(await response.text()).toContain(`<script nonce="${nonce}">`)
    expect((await get(inspector, "/")).status).toBe(200)
  })

  it("lets other paths through", async () => {
    const inspector = createInspector({ token: false, store: createMemoryStore() })
    expect(await inspector(new Request("http://localhost:3000/_route/act"))).toBeUndefined()
    expect(await inspector(new Request("http://localhost:3000/_route/inspectorx"))).toBeUndefined()
    expect(inspector.matches("/_route/inspector/api/workflows")).toBe(true)
    expect(inspector.matches("/_route/manifest.json")).toBe(false)
  })

  it("answers only on a loopback host, from a loopback address", async () => {
    const inspector = createInspector({ token: false, store: createMemoryStore() })
    // A DNS-rebinding page reaches the dev server under its own host name.
    const rebound = await inspector(new Request(BASE, { headers: { host: "evil.example:3000" } }))
    expect(rebound?.status).toBe(403)
    const remote = await inspector(new Request(BASE), { remoteAddress: "192.168.1.20" })
    expect(remote?.status).toBe(403)
    expect((await inspector(new Request(BASE), { remoteAddress: "::ffff:127.0.0.1" }))?.status).toBe(200)
  })

  it("only reads", async () => {
    const inspector = createInspector({ token: false, store: createMemoryStore() })
    const response = await get(inspector, "/api/workflows", { method: "POST" })
    expect(response.status).toBe(405)
    expect(response.headers.get("allow")).toBe("GET, HEAD")
  })

  it("answers nothing under NODE_ENV production", async () => {
    vi.stubEnv("NODE_ENV", "production")
    try {
      const inspector = createInspector({ token: false, store: createMemoryStore() })
      expect(await inspector(new Request(BASE))).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("mounts under another path", async () => {
    const inspector = createInspector({ token: false, store: createMemoryStore(), path: "/dev/route/" })
    expect(inspector.path).toBe("/dev/route")
    const page = await inspector(new Request("http://localhost/dev/route"))
    expect(await page?.text()).toContain('content="/dev/route/api/workflows"')
  })
})

describe("the token (review 8.7)", () => {
  // Under `nuxt dev --host`, another machine reaches the server through nuxi's proxy, with a Host it chose.
  const spoofed = { headers: { host: "localhost:3000" } }

  it("refuses the page and the API without the token, even from a loopback Host", async () => {
    const inspector = createInspector({ store: createMemoryStore(), token: "s3cret" })
    for (const path of ["", "/api/workflows", "/api/workflows/wf/rebuild"]) {
      const response = await inspector(new Request(`${BASE}${path}`, spoofed))
      expect([path, response?.status]).toEqual([path, 401])
    }
    const wrong = await inspector(new Request(`${BASE}?token=guess`, spoofed))
    expect(wrong?.status).toBe(401)
  })

  it("trades the token in the link for a cookie, then answers with the cookie", async () => {
    const inspector = createInspector({ store: createMemoryStore(), token: "s3cret" })
    expect(inspector.entry).toBe("/_route/inspector?token=s3cret")
    const opened = await inspector(new Request(`${BASE}?token=s3cret`, spoofed))
    expect(opened?.status).toBe(303)
    expect(opened?.headers.get("location")).toBe("/_route/inspector")
    const cookie = opened?.headers.get("set-cookie") ?? ""
    expect(cookie).toMatch(/^route_sdk_inspector=s3cret; Path=\/_route\/inspector; HttpOnly; SameSite=Strict$/)
    const withCookie = { headers: { ...spoofed.headers, cookie: "other=1; route_sdk_inspector=s3cret" } }
    expect((await inspector(new Request(BASE, withCookie)))?.status).toBe(200)
    expect((await inspector(new Request(`${BASE}/api/workflows`, withCookie)))?.status).toBe(200)
  })

  it("makes one up when none is given", () => {
    const a = createInspector({ store: createMemoryStore() })
    const b = createInspector({ store: createMemoryStore() })
    expect(a.entry).toMatch(/\?token=\w{32}$/)
    expect(a.entry).not.toBe(b.entry)
    expect(createInspector({ store: createMemoryStore(), token: false }).entry).toBe("/_route/inspector")
  })
})

describe("the API", () => {
  it("lists workflows, newest first", async () => {
    const { store, renamed, recovering } = await recorded()
    const body = await (await get(createInspector({ token: false, store }), "/api/workflows")).json()
    expect(body).toMatchObject({ listing: true })
    expect(body.workflows.map((w: { workflowId: string }) => w.workflowId)).toEqual([recovering, renamed])
  })

  it("says when the store can't list", async () => {
    const { store } = await recorded()
    // Without list: the methods are closures, so copying them keeps them working.
    const unlisted = Object.fromEntries(
      Object.entries(store).filter(([key]) => key !== "list"),
    ) as unknown as ExecutionStore
    const body = await (await get(createInspector({ token: false, store: unlisted }), "/api/workflows")).json()
    expect(body).toEqual({ listing: false })
  })

  it("reads a workflow as each audience, never with a secret", async () => {
    const { store, recovering, finish } = await recorded()
    await finish()
    const inspector = createInspector({ token: false, store })
    const system = await (await get(inspector, `/api/workflows/${recovering}`)).json()
    expect(system).toMatchObject({
      workflowId: recovering,
      audience: "system",
      checkpoint: { seq: expect.any(Number) },
    })
    const profile = system.events.find((e: { type: string }) => e.type === "action.completed")
    expect(profile.data.output).toEqual({ name: "Ada", email: "ada@example.test" })

    const agent = await (await get(inspector, `/api/workflows/${recovering}?audience=agent`)).json()
    expect(agent.events).toHaveLength(system.events.length)
    for (const audience of ["system", "user", "agent"]) {
      const text = await (await get(inspector, `/api/workflows/${recovering}?audience=${audience}`)).text()
      expect(text).not.toContain(SECRET)
    }
  })

  it("rejects an unknown audience or workflow", async () => {
    const { store, recovering } = await recorded()
    const inspector = createInspector({ token: false, store })
    expect((await get(inspector, `/api/workflows/${recovering}?audience=admin`)).status).toBe(400)
    expect((await get(inspector, "/api/workflows/wf_nope")).status).toBe(404)
    expect((await get(inspector, "/api/workflows/wf_nope/rebuild")).status).toBe(404)
    expect((await get(inspector, "/api/workflows/a/b/c")).status).toBe(404)
  })
})

describe("rebuild", () => {
  it("shows what the engine and the agent see at each seq", async () => {
    const { store, recovering, finish } = await recorded()
    const waiting = await rebuild(store, recovering)
    expect(waiting.agent).toMatchObject({ status: "waiting", waitingOn: [{ capability: "account.change-password" }] })
    expect(waiting.engine).toMatchObject({ owner: "u1", open: [{ capability: "account.change-password", step: 1 }] })

    await finish()
    const done = await rebuild(store, recovering)
    expect(done.agent).toMatchObject({ status: "completed", output: { email: "ada@example.test", sessionsRevoked: 2 } })
    // Back in time: the first event only.
    expect((await rebuild(store, recovering, 1)).agent.status).toBe("running")
    expect((await rebuild(store, recovering, 0)).engine).toEqual({ steps: {}, open: [], done: false })
  })

  it("agrees with a checkpoint the engine wrote", async () => {
    const { store, recovering, finish } = await recorded()
    await finish()
    const result = await rebuild(store, recovering, 2)
    expect(result.checkpoint).toMatchObject({ matches: true, differences: [] })
    expect(result.resume).toMatchObject({ matches: true })
  })

  it("flags a checkpoint that disagrees with the history", async () => {
    const { store, recovering } = await recorded()
    const latest = await store.latest(recovering)
    await store.checkpoint(recovering, {
      seq: latest?.seq ?? 0,
      state: { ...(latest?.state as object), open: [], done: true },
    })
    const result = await rebuild(store, recovering)
    expect(result.checkpoint).toMatchObject({ matches: false, differences: ["$.done", "$.open[0]"] })
    expect(result.resume).toMatchObject({ matches: false })
  })

  it("refuses a seq outside the history", async () => {
    const { store, recovering } = await recorded()
    await expect(rebuild(store, recovering, 99)).rejects.toThrow(RangeError)
    const response = await get(createInspector({ token: false, store }), `/api/workflows/${recovering}/rebuild?seq=1.5`)
    expect(response.status).toBe(400)
  })
})

describe("helpers", () => {
  it("compare JSON values whatever their key order", () => {
    expect(differences({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toEqual([])
    expect(differences({ a: 1, x: undefined }, { a: 1 })).toEqual([])
    expect(differences({ a: [1, 2] }, { a: [1] })).toEqual(["$.a[1]"])
  })

  it("tell loopback hosts and addresses", () => {
    expect(["localhost", "app.localhost", "127.0.0.1", "[::1]", "LOCALHOST."].map(isLoopbackHost)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ])
    expect(["localhost.example", "10.0.0.1", "0.0.0.0", ""].some(isLoopbackHost)).toBe(false)
    expect(["127.0.0.1", "::1", "::ffff:127.0.0.1"].every(isLoopbackAddress)).toBe(true)
    expect(["192.168.0.2", "::ffff:10.0.0.1", "::"].some(isLoopbackAddress)).toBe(false)
  })
})
