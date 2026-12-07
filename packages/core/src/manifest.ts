import type { StandardJSONSchemaV1 } from "@standard-schema/spec"
import type { AgentVisibility, Capability, FieldPolicy, Owner, Surface } from "./define.ts"
import { invalidatorId } from "./define.ts"
import { agentOutputVisibility } from "./events.ts"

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
  /** How the output is kept: what an agent may see of it, and what is never stored. */
  output: { agent: AgentVisibility; secret?: true | string[] }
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
  /**
   * The app runs over fake data, outside production, and asked to say so (docs/design/013). An agent testing it may
   * play the person: answer the approval dialog and fill the person's forms, through the page as a person would.
   */
  simulation?: true
  /**
   * Delegation grants are on (docs/design/008): an agent's call needs a grant the person approved. The expiries the
   * app allows, so a client can ask for a grant before its first call instead of after a refusal.
   */
  grants?: { defaultTtlMs: number; maxTtlMs: number }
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
    output: { agent: agentOutputVisibility(capability) },
    surfaces: capability.surfaces ?? [],
  }
  const secretOutput = capability.outputPolicy?.secret
  if (secretOutput === true || (Array.isArray(secretOutput) && secretOutput.length)) {
    entry.output.secret = secretOutput === true ? true : [...secretOutput]
  }
  if (capability.title) entry.title = capability.title
  if (capability.kind === "action") {
    if (capability.confirm) entry.confirm = true
    if (capability.irreversible) entry.irreversible = true
    if (capability.workflow) entry.workflow = true
  } else {
    if (capability.live) entry.live = true
    if (capability.invalidatedBy?.length) entry.invalidatedBy = capability.invalidatedBy.map(invalidatorId)
  }
  return entry
}

/**
 * The public, data-free manifest served at `/.well-known/agent-capabilities.json`. Lists the version the server
 * runs, the highest, of each id. Leaves out system-owned capabilities, which are not callable from outside, and
 * those marked `listed: false`.
 */
export function buildManifest(capabilities: readonly Capability[]): Manifest {
  const seen = new Set<string>()
  const highest = new Map<string, Capability>()
  for (const capability of capabilities) {
    const key = `${capability.id}@${capability.version}`
    if (seen.has(key)) throw new Error(`Duplicate capability "${capability.id}" (version ${capability.version}).`)
    seen.add(key)
    const current = highest.get(capability.id)
    if (!current || capability.version > current.version) highest.set(capability.id, capability)
  }
  return {
    manifest: MANIFEST_VERSION,
    capabilities: [...highest.values()].filter((c) => c.owner !== "system" && c.listed !== false).map(toManifestEntry),
  }
}

/**
 * A capability's name as an MCP or WebMCP tool: its id with `.` as `_` (`account.update-profile` →
 * `account_update-profile`). Model APIs take tool names matching `^[a-zA-Z0-9_-]+$`, and ids hold no `_`, so the
 * name maps back to one id (review 9.2).
 */
export function toolName(id: string): string {
  return id.replaceAll(".", "_")
}
