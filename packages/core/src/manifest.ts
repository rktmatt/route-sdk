import type { StandardJSONSchemaV1 } from "@standard-schema/spec"
import type { Capability, FieldPolicy, Owner, Surface } from "./define.ts"

export const MANIFEST_VERSION = "route-sdk/2"

/** WebMCP tool annotations (WebMCP draft, `ToolAnnotations`). */
export interface ToolAnnotations {
  readOnlyHint: boolean
  consequentialHint: boolean
  untrustedContentHint: boolean
}

export function toolAnnotations(capability: Capability): ToolAnnotations {
  const isAction = capability.kind === "action"
  return {
    readOnlyHint: !isAction,
    consequentialHint: isAction && Boolean(capability.confirm || capability.irreversible),
    // Outputs can hold text other users wrote.
    untrustedContentHint: true,
  }
}

export interface ManifestEntry {
  id: string
  title?: string
  kind: "query" | "action"
  version: number
  description: string
  owner: Owner
  /** JSON Schema (draft 2020-12) of the input, or `null` if the schema library cannot produce one. */
  inputSchema: Record<string, unknown> | null
  annotations: ToolAnnotations
  secretFields: string[]
  surfaces: Surface[]
  confirm?: boolean
  irreversible?: boolean
  live?: boolean
  invalidatedBy?: string[]
  /** A workflow: its steps may wait for the person. */
  workflow?: boolean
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
    inputSchema: inputJsonSchema(capability.input),
    annotations: toolAnnotations(capability),
    secretFields: Object.keys(fields).filter((name) => fields[name]?.secret),
    surfaces: capability.surfaces ?? [],
  }
  if (capability.title) entry.title = capability.title
  if (capability.kind === "action") {
    if (capability.confirm) entry.confirm = true
    if (capability.irreversible) entry.irreversible = true
    if (capability.workflow) entry.workflow = true
  } else {
    if (capability.live) entry.live = true
    if (capability.invalidatedBy?.length) entry.invalidatedBy = [...capability.invalidatedBy]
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
