import type { StandardJSONSchemaV1 } from "@standard-schema/spec"
import type { Capability, FieldPolicy, Owner, Surface } from "./define.ts"

export const MANIFEST_VERSION = "route-sdk/1"

export interface ManifestEntry {
  id: string
  kind: "query" | "action"
  version: number
  description: string
  owner: Owner
  /** JSON Schema (draft 2020-12) of the input, or `null` if the schema library cannot produce one. */
  input: Record<string, unknown> | null
  secretFields: string[]
  surfaces: Surface[]
  confirm?: boolean
  irreversible?: boolean
  live?: boolean
}

export interface Manifest {
  manifest: typeof MANIFEST_VERSION
  capabilities: ManifestEntry[]
}

function inputJsonSchema(schema: unknown): Record<string, unknown> | null {
  const converter = (schema as Partial<StandardJSONSchemaV1>)["~standard"]?.jsonSchema
  if (!converter) return null
  try {
    return converter.input({ target: "draft-2020-12" })
  } catch {
    return null
  }
}

export function toManifestEntry(capability: Capability): ManifestEntry {
  const fields: Record<string, FieldPolicy | undefined> = capability.fields ?? {}
  const entry: ManifestEntry = {
    id: capability.id,
    kind: capability.kind,
    version: capability.version,
    description: capability.description,
    owner: capability.owner,
    input: inputJsonSchema(capability.input),
    secretFields: Object.keys(fields).filter((name) => fields[name]?.secret),
    surfaces: capability.surfaces ?? [],
  }
  if (capability.kind === "action") {
    if (capability.confirm) entry.confirm = true
    if (capability.irreversible) entry.irreversible = true
  } else if (capability.live) {
    entry.live = true
  }
  return entry
}

/**
 * The public, data-free manifest served at `/.well-known/agent-capabilities.json`.
 * System-owned capabilities are omitted: they are not callable from outside.
 */
export function buildManifest(capabilities: readonly Capability[]): Manifest {
  const seen = new Set<string>()
  for (const capability of capabilities) {
    const key = `${capability.id}@${capability.version}`
    if (seen.has(key)) throw new Error(`Duplicate capability "${capability.id}" (version ${capability.version}).`)
    seen.add(key)
  }
  return {
    manifest: MANIFEST_VERSION,
    capabilities: capabilities.filter((c) => c.owner !== "system").map(toManifestEntry),
  }
}
