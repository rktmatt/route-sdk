import type { ManifestEntry } from "./manifest.ts"

export const MANIFEST_PATH = "/.well-known/agent-capabilities.json"
export const DEFAULT_BASE_PATH = "/_route"
export const ACTOR_HEADER = "route-actor"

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
  | { status: "error"; error: { code: string; message: string; issues?: Issue[] } }

export interface DiscoverEntry extends ManifestEntry {
  available: boolean
  /** How a call by this actor would be handled. */
  mode?: "execute" | "handoff"
  reason?: string
}

export interface DiscoverResponse {
  capabilities: DiscoverEntry[]
}
