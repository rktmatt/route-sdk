import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"
import { capabilitiesTemplate, isCapabilityFile } from "../src/templates.ts"

describe("isCapabilityFile", () => {
  it("takes capability files, nested ones included", () => {
    expect(isCapabilityFile("profile.ts")).toBe(true)
    expect(isCapabilityFile("billing/refund.mjs")).toBe(true)
  })

  it("skips declarations, tests, and _-prefixed files or folders", () => {
    for (const path of ["types.d.ts", "profile.test.ts", "profile.spec.js", "_helpers.ts", "_shared/schema.ts"]) {
      expect(isCapabilityFile(path)).toBe(false)
    }
  })
})

describe("capabilitiesTemplate", () => {
  /** Write the generated module next to the fixtures and import it. */
  const load = async (names: string[]) => {
    const files = names.map((name) => ({
      file: fileURLToPath(new URL(`fixtures/${name}.mjs`, import.meta.url)),
      label: `server/capabilities/${name}.ts`,
    }))
    const dir = await mkdtemp(join(tmpdir(), "route-sdk-nuxt-"))
    const path = join(dir, "capabilities.mjs")
    await writeFile(path, capabilitiesTemplate(files))
    try {
      return ((await import(pathToFileURL(path).href)) as { capabilities: unknown[] }).capabilities
    } finally {
      await rm(dir, { recursive: true })
    }
  }

  it("exports the default export of each file", async () => {
    expect(await load(["profile"])).toEqual([{ id: "account.profile", kind: "query" }])
  })

  it("names the file that exports no capability", async () => {
    await expect(load(["profile", "helper"])).rejects.toThrow(
      "server/capabilities/helper.ts has no default-exported capability",
    )
  })
})
