import { describe, expect, it } from "vitest"
import { z } from "zod"
import { buildManifest, defineAction, defineQuery, toManifestEntry } from "../src/index.ts"

const base = { input: z.object({ name: z.string() }), permission: () => true, handler: () => null }

describe("toManifestEntry", () => {
  it("marks queries read-only", () => {
    const entry = toManifestEntry(defineQuery({ id: "account.profile", description: "Profile.", ...base }))
    expect(entry.annotations).toEqual({ readOnlyHint: true, consequentialHint: false, untrustedContentHint: true })
  })

  it("marks confirm and irreversible actions consequential", () => {
    const plain = toManifestEntry(defineAction({ id: "a.plain", description: "x", ...base }))
    const confirm = toManifestEntry(defineAction({ id: "a.confirm", description: "x", confirm: true, ...base }))
    const irreversible = toManifestEntry(defineAction({ id: "a.gone", description: "x", irreversible: true, ...base }))
    expect(plain.annotations).toEqual({ readOnlyHint: false, consequentialHint: false, untrustedContentHint: true })
    expect(confirm.annotations.consequentialHint).toBe(true)
    expect(irreversible.annotations.consequentialHint).toBe(true)
  })

  it("includes the title only when set", () => {
    const titled = toManifestEntry(defineQuery({ id: "a.titled", title: "Titled", description: "x", ...base }))
    const untitled = toManifestEntry(defineQuery({ id: "a.untitled", description: "x", ...base }))
    expect(titled.title).toBe("Titled")
    expect("title" in untitled).toBe(false)
  })

  it("puts the JSON Schema under inputSchema", () => {
    const entry = toManifestEntry(defineQuery({ id: "a.schema", description: "x", ...base }))
    expect(entry.inputSchema).toMatchObject({ type: "object", required: ["name"] })
    expect("input" in entry).toBe(false)
  })

  it("lists what invalidates a live query", () => {
    const entry = toManifestEntry(
      defineQuery({ id: "a.live", description: "x", live: true, invalidatedBy: ["a.update"], ...base }),
    )
    expect(entry).toMatchObject({ live: true, invalidatedBy: ["a.update"] })
    expect("invalidatedBy" in toManifestEntry(defineQuery({ id: "a.still", description: "x", ...base }))).toBe(false)
  })

  it("describes how the output is kept, without saying what it holds", () => {
    const userOwned = toManifestEntry(defineAction({ id: "a.mine", description: "x", ...base }))
    const shared = defineAction({ id: "a.token", description: "x", owner: "shared", ...base })
    expect(userOwned.output).toEqual({ agent: "status" })
    expect(toManifestEntry(shared).output).toEqual({ agent: "full" })
    expect(toManifestEntry({ ...shared, outputPolicy: { secret: ["token"] } }).output).toEqual({
      agent: "full",
      secret: ["token"],
    })
    expect(toManifestEntry({ ...shared, outputPolicy: { secret: [] } }).output).toEqual({ agent: "full" })
  })
})

describe("buildManifest", () => {
  it("is version route-sdk/2", () => {
    expect(buildManifest([]).manifest).toBe("route-sdk/2")
  })

  it("lists only the version the server runs, the highest", () => {
    const v1 = defineAction({ id: "a.rename", description: "v1", ...base })
    const v2 = defineAction({ id: "a.rename", description: "v2", version: 2, ...base })
    expect(buildManifest([v2, v1]).capabilities.map((c) => [c.id, c.version])).toEqual([["a.rename", 2]])
    expect(() => buildManifest([v1, v1])).toThrow(/Duplicate/)
  })

  it("leaves out system-owned and unlisted capabilities", () => {
    const shown = defineQuery({ id: "a.shown", description: "x", ...base })
    const system = defineQuery({ id: "a.system", description: "x", owner: "system", ...base })
    const admin = defineAction({ id: "admin.delete-user", description: "x", listed: false, ...base })
    expect(buildManifest([shown, system, admin]).capabilities.map((c) => c.id)).toEqual(["a.shown"])
  })
})
