import type { ManifestEntry } from "./manifest.ts"

export const MANIFEST_PATH = "/.well-known/agent-capabilities.json"
export const DEFAULT_BASE_PATH = "/_route"
export const ACTOR_HEADER = "route-actor"
/**
 * The query parameter on a handoff link from outside the page, such as an MCP agent's: the client opens that
 * workflow's waiting handoff, and the person's call continues it (review 9.1).
 */
export const WORKFLOW_PARAM = "route-workflow"

export interface Issue {
  message: string
  path?: (string | number)[]
}

/** Body of every `/act` and `/query` response. */
export type ActResponse =
  | { status: "ok"; output: unknown }
  | {
      status: "handoff"
      reason: "user-owned" | "confirm"
      capability: string
      surfaces: ManifestEntry["surfaces"]
      /** With a store: the workflow that records this handoff. Send it back with the person's own call. */
      workflowId?: string
    }
  | {
      status: "error"
      error: {
        code: string
        message: string
        issues?: Issue[]
        /** With `grant_required` or `grant_invalid`: the expiries the app allows, to ask for a grant. */
        grant?: { defaultTtlMs: number; maxTtlMs: number }
      }
    }

export interface DiscoverEntry extends ManifestEntry {
  available: boolean
  /** How a call by this actor would be handled. */
  mode?: "execute" | "handoff"
  reason?: string
  /** With delegation grants on: whether the caller's grant covers this capability. */
  granted?: boolean
}

export interface DiscoverResponse {
  capabilities: DiscoverEntry[]
}
