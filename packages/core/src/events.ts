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
  /** What of the output was removed as secret: `true` for all of it, or its top-level keys. Never stored. */
  redactedOutput?: true | string[]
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

/**
 * An agent's default view of an output: closed when the output comes from a step the agent couldn't take
 * itself (a user-owned or `confirm` action), open otherwise, since the agent could call it and read it anyway.
 */
function defaultOutputVisibility(capability: Capability): AgentVisibility {
  const handedOff = capability.owner === "user" || (capability.kind === "action" && capability.confirm === true)
  return handedOff ? "status" : "full"
}

/** What an agent may see of a capability's output, after defaults. History and the manifest both use it. */
export function agentOutputVisibility(capability: Capability): AgentVisibility {
  return capability.outputPolicy?.visibility?.agent ?? defaultOutputVisibility(capability)
}

function policyOf(capability: Capability | undefined): VisibilityPolicy {
  if (!capability) return DEFAULT_POLICY
  const fields: Record<string, FieldPolicy | undefined> = capability.fields ?? {}
  const input: Record<string, AgentVisibility> = {}
  for (const [name, policy] of Object.entries(fields)) {
    const visibility = policy?.visibility?.agent
    if (visibility) input[name] = visibility
  }
  return { input, inputDefault: "status", output: agentOutputVisibility(capability) }
}

/** Whether any of a capability's output is secret, which keeps it out of workflows. */
export function hasSecretOutput(capability: Capability): boolean {
  const secret = capability.outputPolicy?.secret
  return secret === true || (Array.isArray(secret) && secret.length > 0)
}

/** The output to store, and what was removed from it. Fails closed: listed keys on a non-object drop it all. */
function stripOutput(
  capability: Capability,
  output: unknown,
): { kept?: { value: unknown }; removed?: true | string[] } {
  const secret = capability.outputPolicy?.secret
  if (secret === undefined || (Array.isArray(secret) && secret.length === 0)) return { kept: { value: output } }
  if (secret === true || !isRecord(output)) return { removed: true }
  const removed = secret.filter((key) => key in output)
  const kept = Object.fromEntries(Object.entries(output).filter(([key]) => !secret.includes(key)))
  return { kept: { value: kept }, ...(removed.length ? { removed } : {}) }
}

/**
 * The output with what `outputPolicy.secret` names removed: the whole output for `true`, or for listed keys on an
 * output that isn't an object (`undefined` then). Anything kept past the call, such as a cached reply, goes through it.
 */
export function withoutSecretOutput(capability: Capability, output: unknown): unknown {
  return stripOutput(capability, output).kept?.value
}

/** Value shapes of well-known credentials, for a development warning (review log 0.16). */
const SECRET_VALUES: readonly [string, RegExp][] = [
  ["a Stripe secret key", /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{10,}/],
  ["a GitHub token", /\bgh[pousr]_[0-9A-Za-z]{30,}/],
  ["a Slack token", /\bxox[abprs]-[0-9A-Za-z-]{10,}/],
  ["an AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["an Anthropic or OpenAI key", /\bsk-(?:ant|proj)-[0-9A-Za-z_-]{20,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a JWT", /\beyJ[0-9A-Za-z_-]+\.eyJ[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+/],
]

/** Whether `NODE_ENV` is `"production"`, in any runtime: false where there is no `process`. */
export const isProduction = (): boolean =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.NODE_ENV === "production"

const warned = new Set<string>()

/** Warn, once per capability and path, when a value about to be stored looks like a credential. Never prints it. */
function warnSecretLooking(capability: Capability, path: string, value: unknown, depth = 0): void {
  if (depth > 8) return
  if (typeof value === "string") {
    const match = SECRET_VALUES.find(([, pattern]) => pattern.test(value))
    const key = `${capability.id}:${path}`
    if (!match || warned.has(key)) return
    warned.add(key)
    const fix = path.startsWith("output") ? "mark it in `outputPolicy.secret`" : "mark its field `secret: true`"
    console.warn(
      `Route SDK: ${capability.id} ${path} holds what looks like ${match[0]}, and is about to be stored. If it is a secret, ${fix}.`,
    )
  } else if (Array.isArray(value)) {
    for (const item of value) warnSecretLooking(capability, `${path}[]`, item, depth + 1)
  } else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) warnSecretLooking(capability, `${path}.${key}`, item, depth + 1)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * Build an event for `ExecutionStore.append`. Removes the capability's `secret` input fields and secret output
 * here, in the app's process, so a store never receives them. Input that isn't an object is dropped: its fields
 * can't be matched to their policies. Outside production, warns when a value left in looks like a credential.
 */
export function createEvent(draft: EventDraft): PendingEvent {
  const { capability, data, ...rest } = draft
  const event: Omit<ExecutionEvent, "id" | "seq" | "at"> = {
    ...rest,
    ...(capability ? { capability: capability.id } : {}),
    policy: policyOf(capability),
  }

  if (data) {
    const { input, output, ...other } = data
    const stored: EventData = structuredClone(other)
    if ("output" in data) {
      if (!capability) throw new TypeError("createEvent: pass the capability with its output, to remove secrets.")
      const { kept, removed } = stripOutput(capability, output)
      if (kept) stored.output = structuredClone(kept.value)
      if (removed) event.redactedOutput = removed
    }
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
    if (capability && !isProduction()) {
      const fields: Record<string, FieldPolicy | undefined> = capability.fields ?? {}
      for (const [name, value] of Object.entries(stored.input ?? {})) {
        // `secret: false` says someone reviewed the field.
        if (fields[name]?.secret !== false) warnSecretLooking(capability, `input.${name}`, value)
      }
      if ("output" in stored) warnSecretLooking(capability, "output", stored.output)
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
