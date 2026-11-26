import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { discover } from "../src/discover.ts"
import { inspect } from "../src/inspect.ts"
import { loadCapabilities } from "../src/load.ts"
import { validate } from "../src/validate.ts"
import { tempApp } from "./app.ts"

const apps: { remove: () => void }[] = []
afterEach(() => {
  for (const app of apps.splice(0)) app.remove()
})
const app = (files: Record<string, string>) => {
  const made = tempApp(files)
  apps.push(made)
  return made.root
}

const ROUTES = {
  // Nuxt
  "server/api/account/profile.get.ts": `/** Read the signed-in user's profile. */
export default defineEventHandler(() => ({ name: "Ada" }))`,
  "server/api/account/password.post.ts": `import { z } from "zod"
const body = z.object({ current: z.string(), newPassword: z.string().min(12) })
export default defineEventHandler(async (event) => readValidatedBody(event, body.parse))`,
  "server/api/health.ts": `export default defineEventHandler(() => "ok")`,
  "server/api/users/[id].delete.ts": `export default defineEventHandler(() => null)`,
  // Next
  "app/api/orders/[orderId]/route.ts": `// Read one order.
export async function GET() { return Response.json({}) }
export const DELETE = async () => new Response(null)`,
  "app/(shop)/cart/actions.ts": `"use server"
import { z } from "zod"
const schema = z.object({ sku: z.string(), quantity: z.number() })
/** Add an item to the cart. */
export async function addToCart(form: FormData) { return schema.parse(form) }`,
  // SvelteKit
  "src/routes/api/newsletter/+server.ts": `import { z } from "zod"
const input = z.object({ email: z.string(), address: other })
export const POST = async () => new Response(null)`,
  // Not endpoints
  "server/utils/db.ts": `export const db = {}`,
  "app/page.tsx": `export default function Page() { return null }`,
  "node_modules/x/server/api/nope.get.ts": `export default defineEventHandler(() => 1)`,
}

describe("discover", () => {
  it("finds endpoints in each framework's files and names them from their paths", () => {
    const root = app(ROUTES)
    const drafts = discover({ cwd: root, dryRun: true })
    expect(drafts.map((d) => [d.id, d.kind, d.framework, d.method, d.route])).toEqual([
      ["actions.add-to-cart", "action", "server-function", "FUNCTION", "addToCart"],
      ["orders.by-order-id.read", "query", "next", "GET", "/api/orders/:orderId"],
      ["orders.by-order-id.delete", "action", "next", "DELETE", "/api/orders/:orderId"],
      ["account.password", "action", "nuxt", "POST", "/api/account/password"],
      ["account.profile", "query", "nuxt", "GET", "/api/account/profile"],
      ["health.call", "action", "nuxt", "ANY", "/api/health"],
      ["users.by-id", "action", "nuxt", "DELETE", "/api/users/:id"],
      ["newsletter.create", "action", "sveltekit", "POST", "/api/newsletter"],
    ])
    expect(drafts.every((d) => d.status === "dry-run")).toBe(true)
  })

  it("writes closed drafts that copy a self-contained zod input and mark secret-looking fields", () => {
    const root = app(ROUTES)
    discover({ cwd: root })
    const password = readFileSync(join(root, "server/capabilities/account-password.ts"), "utf8")
    expect(password).toContain("draft: true,")
    expect(password).toContain("input: z.object({ current: z.string(), newPassword: z.string().min(12) }),")
    expect(password).toContain('fields: { "newPassword": { secret: true } },')
    expect(password).toContain('owner: "user",')
    expect(password).toContain('throw new RouteError("not_implemented"')

    const profile = readFileSync(join(root, "server/capabilities/account-profile.ts"), "utf8")
    expect(profile).toContain('description: "Read the signed-in user\'s profile.",')
    expect(profile).toContain("defineQuery")
    // A schema that reads other names can't be copied on its own.
    const newsletter = readFileSync(join(root, "server/capabilities/newsletter-create.ts"), "utf8")
    expect(newsletter).toContain("input: z.object({}), // TODO: the route's input.")
  })

  it("never overwrites, and skips ids that already exist", () => {
    const root = app({
      ...ROUTES,
      "server/capabilities/profile.ts": `export default defineQuery({ id: "account.profile" })`,
    })
    const first = discover({ cwd: root })
    expect(first.find((d) => d.id === "account.profile")?.status).toBe("id-taken")
    const again = discover({ cwd: root })
    expect(again.filter((d) => d.status === "written")).toEqual([])
  })

  it("writes drafts that load, validate and stay out of the manifest", async () => {
    const root = app(ROUTES)
    discover({ cwd: root })
    const loaded = await loadCapabilities({ cwd: root })
    expect(loaded).toHaveLength(8)
    const capabilities = loaded.map((l) => l.capability)

    const report = validate(capabilities)
    expect(report.errors).toEqual([])
    expect(report.warnings.map((w) => w.code)).toEqual(Array.from({ length: 8 }, () => "draft"))
    expect(validate(capabilities, { strict: true }).errors).toHaveLength(8)

    const { manifest } = await inspect(capabilities)
    expect(manifest.capabilities).toEqual([])
  })
})
