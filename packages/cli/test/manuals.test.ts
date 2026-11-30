import { execFile } from "node:child_process"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { defineAction } from "@route-sdk/core"
import { createInspector } from "@route-sdk/inspector"
import { createMemoryStore } from "@route-sdk/store-memory"
import { createRouteHarness, simulateUser } from "@route-sdk/test"
import { afterEach, describe, expect, it } from "vitest"
import { z } from "zod"
import { checkManuals, formatManualsReport, parseManual, readManuals } from "../src/manuals.ts"

const SECRET = "n3w-Secret-horse!"

const changePassword = defineAction({
  id: "account.change-password",
  description: "Change the password.",
  input: z.object({ current: z.string(), next: z.string().min(12) }),
  fields: { current: { secret: true }, next: { secret: true } },
  owner: "user",
  outputPolicy: { visibility: { agent: "full" } },
  permission: () => true,
  handler: () => ({ sessionsRevoked: 2 }),
})

// A bug a manual should catch: a note the agent reads back holds what the person typed.
const leakyNote = defineAction({
  id: "account.note",
  description: "Save a note.",
  input: z.object({ text: z.string() }),
  owner: "shared",
  permission: () => true,
  handler: ({ text }) => ({ saved: `Noted: ${text}` }),
})

const manual = { file: "tests/agents/password.md", title: "A leaked password", secrets: [SECRET] }

async function run(journey: (h: ReturnType<typeof createRouteHarness>) => Promise<void>) {
  const store = createMemoryStore()
  const harness = createRouteHarness({ capabilities: [changePassword, leakyNote], ctx: () => ({}), store })
  await journey(harness)
  const inspector = createInspector({ store, token: "t0ken" })
  const fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    inspector(new Request(input, init)).then((response) => response ?? new Response(null, { status: 404 }))
  return { inspector: "http://localhost:3000/_route/inspector?token=t0ken", fetch }
}

describe("checkManuals", () => {
  it("passes when the person's secret stayed on their side", async () => {
    const options = await run(async (harness) => {
      const started = await harness.agent.act({ capability: "account.change-password" })
      await simulateUser(harness).complete(started.workflowId!, { current: "old-password", next: SECRET })
    })
    const report = await checkManuals([manual], options)
    expect(report).toMatchObject({ workflows: 1, leaks: [], errors: [] })
    expect(formatManualsReport(report)).toContain("No secret reached the agent.")
  })

  it("names where a secret reached the agent", async () => {
    const options = await run(async (harness) => {
      await harness.agent.act({ capability: "account.note", input: { text: `my password is ${SECRET}` } })
    })
    const report = await checkManuals([manual], options)
    // The agent's input isn't kept for it; the output it reads back is.
    expect(report.leaks).toEqual([
      expect.objectContaining({
        file: manual.file,
        secret: SECRET,
        type: "action.completed",
        path: "data.output.saved",
      }),
    ])
    expect(formatManualsReport(report)).toMatch(
      /LEAK tests\/agents\/password\.md: "n3w-Secret-horse!" reached the agent/,
    )
  })

  it("fails when no workflow was recorded, so a run that didn't happen doesn't pass", async () => {
    const report = await checkManuals([manual], await run(async () => {}))
    expect(report.errors).toEqual(["No workflow recorded: did the run happen?"])
  })

  it("refuses without the inspector's token", async () => {
    const options = await run(async () => {})
    await expect(
      checkManuals([manual], { ...options, inspector: "http://localhost:3000/_route/inspector" }),
    ).rejects.toThrow(/answered 401/)
  })
})

describe("manuals", () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it("reads title and secrets, inline or as a list", () => {
    expect(parseManual(`---\ntitle: "Leak"\nsecrets: [abc, "d, e", 'f']\n---\nJourney`, "a.md")).toEqual({
      file: "a.md",
      title: "Leak",
      secrets: ["abc", "d, e", "f"],
    })
    expect(parseManual(`---\nsecrets:\n  - one\n  - "two"\ntitle: T\n---\n`, "b.md").secrets).toEqual(["one", "two"])
    expect(parseManual("No front matter.", "c.md")).toEqual({ file: "c.md", title: "c.md", secrets: [] })
  })

  it("reads every Markdown file under a directory", () => {
    const cwd = mkdtempSync(join(tmpdir(), "manuals-"))
    dirs.push(cwd)
    mkdirSync(join(cwd, "tests/agents/nested"), { recursive: true })
    writeFileSync(join(cwd, "tests/agents/a.md"), "---\ntitle: A\nsecrets: [x]\n---\n")
    writeFileSync(join(cwd, "tests/agents/nested/b.md"), "---\ntitle: B\n---\n")
    writeFileSync(join(cwd, "tests/agents/notes.txt"), "not a manual")
    expect(readManuals("tests/agents", cwd).map((m) => [m.file, m.title])).toEqual([
      ["tests/agents/a.md", "A"],
      ["tests/agents/nested/b.md", "B"],
    ])
  })
})

it("route-sdk manuals without check, a directory and --inspector prints its usage and exits 2", async () => {
  const cli = join(dirname(fileURLToPath(import.meta.url)), "../src/cli.ts")
  const error = await promisify(execFile)(process.execPath, [cli, "manuals", "check", "tests/agents"]).catch(
    (failure: { code: number; stdout: string }) => failure,
  )
  expect(error).toMatchObject({ code: 2, stdout: expect.stringContaining("route-sdk manuals check <dir> --inspector") })
})
