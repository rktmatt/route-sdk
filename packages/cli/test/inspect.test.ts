import { execFile } from "node:child_process"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { afterEach, describe, expect, it, vi } from "vitest"
import { formatInspect, inspect } from "../src/inspect.ts"
import { loadCapabilities } from "../src/load.ts"
import { tempApp } from "./app.ts"

const CLI = join(dirname(fileURLToPath(import.meta.url)), "../src/cli.ts")
const run = promisify(execFile)

const apps: { remove: () => void }[] = []
afterEach(() => {
  for (const app of apps.splice(0)) app.remove()
})

const CAPABILITIES = {
  "server/capabilities/profile.ts": `import { defineQuery } from "@route-sdk/core"
import { z } from "zod"
export default defineQuery({
  id: "account.profile",
  description: "Read the profile.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  handler: () => ({}),
})`,
  "server/capabilities/password.ts": `import { defineAction } from "@route-sdk/core"
import { z } from "zod"
export default defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ current: z.string(), newPassword: z.string() }),
  fields: { current: { secret: true } },
  owner: "user",
  permission: ({ principal }) => principal.authenticated,
  handler: () => ({}),
})`,
}

function capabilitiesApp() {
  const made = tempApp(CAPABILITIES)
  apps.push(made)
  return made.root
}

/** Run the CLI from source, as `route-sdk` would run from dist. */
async function cli(args: string[], cwd: string) {
  try {
    const { stdout } = await run(process.execPath, [CLI, ...args], { cwd })
    return { code: 0, stdout }
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string }
    return { code: failed.code, stdout: failed.stdout + failed.stderr }
  }
}

describe("inspect", () => {
  it("runs permission for the principal, as the app does", async () => {
    const capabilities = (await loadCapabilities({ cwd: capabilitiesApp() })).map((l) => l.capability)
    const anonymous = await inspect(capabilities)
    expect(anonymous.discovery.map((e) => [e.id, e.available, e.reason])).toEqual([
      ["account.change-password", false, "permission"],
      ["account.profile", false, "permission"],
    ])
    const signedIn = await inspect(capabilities, { principal: { authenticated: true, userId: "u1" } })
    expect(signedIn.discovery.map((e) => [e.id, e.mode])).toEqual([
      ["account.change-password", "handoff"],
      ["account.profile", "execute"],
    ])
    expect(formatInspect(signedIn)).toContain("account.change-password  action, owner user → handoff secret: current")
  })

  it("works under NODE_ENV=production, without grants (review 8.3)", async () => {
    const capabilities = (await loadCapabilities({ cwd: capabilitiesApp() })).map((l) => l.capability)
    vi.stubEnv("NODE_ENV", "production")
    try {
      const result = await inspect(capabilities, { principal: { authenticated: true, userId: "u1" } })
      expect(result.discovery.map((e) => e.id)).toContain("account.change-password")
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("resolves the app's import aliases from Nuxt's .nuxt/tsconfig.server.json (review 8.5)", async () => {
    const made = tempApp({
      "nuxt.config.ts": "export default {}",
      ".nuxt/tsconfig.server.json": JSON.stringify({
        compilerOptions: { paths: { "~~/*": ["../*"], "#shared/*": ["../shared/*"], h3: ["../node_modules/h3"] } },
      }),
      "shared/ids.ts": `export const ID = "account.profile"`,
      "server/utils/rules.ts": `export const signedIn = ({ principal }: { principal: { authenticated: boolean } }) => principal.authenticated`,
      "server/capabilities/profile.ts": `import { defineQuery } from "@route-sdk/core"
import { z } from "zod"
import { ID } from "#shared/ids"
import { signedIn } from "~~/server/utils/rules"
export default defineQuery({ id: ID, description: "Read.", input: z.object({}), owner: "shared", permission: signedIn, handler: () => ({}) })`,
    })
    apps.push(made)
    const loaded = await loadCapabilities({ cwd: made.root })
    expect(loaded.map((l) => l.capability.id)).toEqual(["account.profile"])
  })

  it("resolves tsconfig.json paths, and says to run nuxt prepare when .nuxt is missing", async () => {
    const capability = `import { defineQuery } from "@route-sdk/core"
import { z } from "zod"
import { signedIn } from "@/lib/rules"
export default defineQuery({ id: "a.b", description: "Read.", input: z.object({}), owner: "shared", permission: signedIn, handler: () => ({}) })`
    const next = tempApp({
      "tsconfig.json": `{
  // Next writes comments here.
  "compilerOptions": { "paths": { "@/*": ["./src/*"] } },
}`,
      "src/lib/rules.ts": "export const signedIn = () => false",
      "server/capabilities/a.ts": capability,
    })
    apps.push(next)
    expect((await loadCapabilities({ cwd: next.root })).map((l) => l.capability.id)).toEqual(["a.b"])

    const unprepared = tempApp({ "nuxt.config.ts": "export default {}", "server/capabilities/a.ts": capability })
    apps.push(unprepared)
    await expect(loadCapabilities({ cwd: unprepared.root })).rejects.toThrow(/nuxt prepare/)
  })

  it("loads an entry that exports capabilities", async () => {
    const made = tempApp({
      ...CAPABILITIES,
      "routes.ts": `import a from "./server/capabilities/profile"\nexport const capabilities = [a]`,
    })
    apps.push(made)
    expect(await loadCapabilities({ cwd: made.root, entry: "routes.ts" })).toHaveLength(1)
  })

  it("refuses a file that isn't a capability", async () => {
    const made = tempApp({ "server/capabilities/nope.ts": "export default { id: 1 }" })
    apps.push(made)
    await expect(loadCapabilities({ cwd: made.root })).rejects.toThrow(/nope\.ts doesn't default-export a capability/)
  })
})

describe("the route-sdk command", () => {
  it("fails validate on a secret-looking field, with exit code 1", async () => {
    const root = capabilitiesApp()
    const { code, stdout } = await cli(["validate"], root)
    expect(code).toBe(1)
    expect(stdout).toContain('account.change-password: "newPassword" looks like a secret')

    const json = await cli(["validate", "--json"], root)
    expect(JSON.parse(json.stdout)).toMatchObject({
      checked: 2,
      errors: [{ code: "unmarked-secret", field: "newPassword" }],
    })
  })

  it("prints inspect for a principal", async () => {
    const { code, stdout } = await cli(
      ["inspect", "--principal", '{"authenticated":true}', "--actor", "user"],
      capabilitiesApp(),
    )
    expect(code).toBe(0)
    expect(stdout).toContain("account.profile  query, owner shared → execute")
  })

  it("prints help, and exits 2 on an unknown command", async () => {
    expect((await cli(["help"], ".")).stdout).toContain("route-sdk <command>")
    expect((await cli(["nope"], ".")).code).toBe(2)
  })

  it("prints help for --help and -h, before and after a command, with exit 0 (review 8.4)", async () => {
    for (const args of [["--help"], ["-h"], ["validate", "--help"], ["inspect", "-h"]]) {
      const { code, stdout } = await cli(args, ".")
      expect([args, code]).toEqual([args, 0])
      expect(stdout).toContain("route-sdk <command>")
    }
  })
})
