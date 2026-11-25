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
})

describe("buildManifest", () => {
  it("is version route-sdk/2", () => {
    expect(buildManifest([]).manifest).toBe("route-sdk/2")
  })
})
