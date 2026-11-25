import type { ActorKind, AgentVisibility, Audience, Capability, FieldPolicy } from "./define.ts"

/** What happened in a workflow. See docs/design/005. */
export type ExecutionEventType =
  | "workflow.started"
  | "action.requested"
  | "action.completed"
  | "action.failed"
  | "handoff.opened"
  | "handoff.completed"
  | "workflow.completed"
  | "workflow.failed"

export interface EventActor {
  kind: ActorKind
  /** The user's id, or an agent's once grants identify it. */
  id?: string
  /** For an agent: the user whose session it acted in. */
  onBehalfOf?: string
}

export interface EventData {
  /** Input without its secret fields. */
  input?: Record<string, unknown>
  output?: unknown
  error?: { code: string; message: string }
  reason?: string
}

/** Agent visibility when the event was written. Projections apply it at read time. */
export interface VisibilityPolicy {
  input: Record<string, AgentVisibility>
  inputDefault: AgentVisibility
  output: AgentVisibility
}

/** An event as a store keeps it. */
export interface ExecutionEvent {
  id: string
  workflowId: string
  /** 1, 2, 3 … per workflow, with no gaps. Assigned by the store. */
  seq: number
  /** ISO 8601. Assigned by the store. */
  at: string
  actor: EventActor
  type: ExecutionEventType
  capability?: string
  data?: EventData
  /** Names of the input fields removed as secret. Their values are never stored. */
  redacted?: string[]
  idempotencyKey?: string
  policy: VisibilityPolicy
}

/** An event as one audience reads it. */
export type ProjectedEvent = Omit<ExecutionEvent, "policy">

declare const pendingBrand: unique symbol

/** An event ready to append: secrets removed and policy captured. Only `createEvent` makes one. */
export type PendingEvent = Omit<ExecutionEvent, "id" | "seq" | "at"> & { readonly [pendingBrand]: true }

export interface EventDraft {
  workflowId: string
  type: ExecutionEventType
  actor: EventActor
  /** Needed whenever `data.input` is given: its field policies decide what is stored. */
  capability?: Capability
  data?: Omit<EventData, "input"> & { input?: unknown }
  idempotencyKey?: string
}

const DEFAULT_POLICY: VisibilityPolicy = { input: {}, inputDefault: "status", output: "full" }

function policyOf(capability: Capability | undefined): VisibilityPolicy {
  if (!capability) return DEFAULT_POLICY
  const fields: Record<string, FieldPolicy | undefined> = capability.fields ?? {}
  const input: Record<string, AgentVisibility> = {}
  for (const [name, policy] of Object.entries(fields)) {
    const visibility = policy?.visibility?.agent
    if (visibility) input[name] = visibility
  }
  return { input, inputDefault: "status", output: capability.outputPolicy?.visibility?.agent ?? "full" }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * Build an event for `ExecutionStore.append`. Removes the capability's `secret` input fields here, in the
 * app's process, so a store never receives them. Input that isn't an object is dropped: its fields can't be
 * matched to their policies.
 */
export function createEvent(draft: EventDraft): PendingEvent {
  const { capability, data, ...rest } = draft
  const event: Omit<ExecutionEvent, "id" | "seq" | "at"> = {
    ...rest,
    ...(capability ? { capability: capability.id } : {}),
    policy: policyOf(capability),
  }

  if (data) {
    const { input, ...other } = data
    const stored: EventData = structuredClone(other)
    if (input !== undefined) {
      if (!capability) throw new TypeError("createEvent: pass the capability with its input, to remove secret fields.")
      if (isRecord(input)) {
        const fields: Record<string, FieldPolicy | undefined> = capability.fields ?? {}
        const secret = Object.keys(fields).filter((name) => fields[name]?.secret)
        const kept = Object.fromEntries(Object.entries(input).filter(([name]) => !secret.includes(name)))
        stored.input = structuredClone(kept)
        const removed = secret.filter((name) => name in input)
        if (removed.length) event.redacted = removed
      }
    }
    if (Object.keys(stored).length) event.data = stored
  }
  return event as PendingEvent
}

/** Type and size of a value, never its content. */
export function summarize(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return { type: "string", length: value.length }
  if (Array.isArray(value)) return { type: "array", length: value.length }
  if (value === null) return { type: "null" }
  if (typeof value === "object") return { type: "object", keys: Object.keys(value) }
  return { type: typeof value }
}

function applyVisibility(visibility: AgentVisibility, value: unknown): { value: unknown } | undefined {
  if (visibility === "status") return undefined
  return { value: visibility === "summary" ? summarize(value) : value }
}

/** What `audience` may read of a stored event. Stores call this in `read` and `subscribe`. */
export function project(event: ExecutionEvent, audience: Audience): ProjectedEvent {
  const { policy, data, ...rest } = event
  if (audience !== "agent" || !data) return data ? { ...rest, data } : rest

  const visible: EventData = {}
  if (data.input) {
    const input: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(data.input)) {
      const shown = applyVisibility(policy.input[name] ?? policy.inputDefault, value)
      if (shown) input[name] = shown.value
    }
    if (Object.keys(input).length) visible.input = input
  }
  if ("output" in data) {
    const shown = applyVisibility(policy.output, data.output)
    if (shown) visible.output = shown.value
  }
  // What the caller was already told.
  if (data.error) visible.error = data.error
  if (data.reason !== undefined) visible.reason = data.reason
  return Object.keys(visible).length ? { ...rest, data: visible } : rest
}
