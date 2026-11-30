import type { StandardSchemaV1 } from "@standard-schema/spec"
import type { WorkflowRun } from "./workflow.ts"

/** Who may perform a capability or workflow step. See docs/design/001 §6. */
export type Owner = "agent" | "user" | "shared" | "system"

/** Kinds of actor recorded in the execution store. */
export type ActorKind = "user" | "agent" | "system"

/** Audiences a history projection is computed for. */
export type Audience = ActorKind

/** How much of a value an agent may see afterwards. */
export type AgentVisibility = "status" | "summary" | "full"

/** Policy for one top-level input field. A nested secret is covered by marking its top-level field. */
export interface FieldPolicy {
  /** Redacted before persistence. Never reaches the store, logs or any projection. */
  secret?: boolean
  visibility?: { agent?: AgentVisibility }
}

export interface OutputPolicy {
  /**
   * Removed before persistence, like a secret input field: `true` for the whole output, or the top-level keys
   * that hold a secret. An output that isn't an object loses everything when keys are listed. A capability with
   * a secret output can't be a workflow step: steps are replayed from history, which never holds it.
   */
  secret?: true | string[]
  /**
   * What an agent may see of the output in stored history. Defaults to `"status"` for a user-owned or `confirm`
   * action, whose output comes from a step the agent couldn't take, and to `"full"` otherwise.
   */
  visibility?: { agent?: AgentVisibility }
}

/** A UI presentation of a capability, addressed by id only (no framework coupling). */
export interface Surface {
  id: string
  kind: "page" | "modal" | "embedded"
  /** Required for `page`; used as navigation fallback for the other kinds. */
  href?: string
}

export interface Principal {
  authenticated: boolean
  userId?: string
  /** The session the call came from. Delegation grants are bound to it (docs/design/008). */
  sessionId?: string
  /** Who is making this call. */
  actor: ActorKind
  /** For an agent call with grants on: the grant it holds. A grant never adds a permission. */
  grant?: { id: string; agent: string; scopes: string[] }
}

/**
 * Capability-level permission: may this principal use the capability at all?
 * It sees no input, so discovery can evaluate it. Checks on a specific resource
 * ("may this user edit this document?") belong in the handler: throw a `RouteError`.
 */
export interface PolicyContext {
  principal: Principal
}

export interface HandlerContext<Context> {
  principal: Principal
  ctx: Context
}

interface CapabilityBase<In extends StandardSchemaV1, Context> {
  /** Stable, dotted id, e.g. `account.change-password`. */
  id: string
  /** Short human label. Browsers may show it when asking the person to approve a tool call. */
  title?: string
  description: string
  version?: number
  input: In
  fields?: Partial<Record<keyof StandardSchemaV1.InferOutput<In> & string, FieldPolicy>>
  /** How the output is stored. The caller's own response always holds the full output. */
  outputPolicy?: OutputPolicy
  /** Defaults to `"user"`: a new capability is closed to agents until opened. */
  owner?: Owner
  permission: (context: PolicyContext) => boolean | Promise<boolean>
  surfaces?: Surface[]
  /**
   * `false` leaves it out of the public manifest, so anonymous visitors don't see it; signed-in callers still find
   * it through `/_route/capabilities` when they may use it. Not access control: `permission` is.
   */
  listed?: false
  /**
   * Written by `route-sdk discover` and not yet reviewed. The server leaves a draft out entirely: not in the
   * manifest, not discoverable, not callable. Deleting the flag is the approval (docs/design/010).
   */
  draft?: true
  /** Brand only; gives `Context` an inference site. */
  readonly __context?: Context
}

/** An action that re-runs a live query: by id for the same user's subscribers, or for everyone with `scope: "all"`. */
export type Invalidator = string | { capability: string; scope: "all" }

/** The action id of an invalidator. */
export const invalidatorId = (invalidator: Invalidator): string =>
  typeof invalidator === "string" ? invalidator : invalidator.capability

export interface QueryDefinition<
  In extends StandardSchemaV1 = StandardSchemaV1,
  Out = unknown,
  Context = unknown,
> extends CapabilityBase<In, Context> {
  /** Pushes updates to subscribers (replaces a separate `defineResource`). */
  live?: boolean
  /**
   * Actions whose completion re-runs this query for its live subscribers. An id re-runs it for subscribers of the
   * same user, as for per-user data; `{ capability, scope: "all" }` re-runs it for everyone, as for shared data.
   */
  invalidatedBy?: Invalidator[]
  handler: (input: StandardSchemaV1.InferOutput<In>, context: HandlerContext<Context>) => Out | Promise<Out>
}

export interface ActionDefinition<
  In extends StandardSchemaV1 = StandardSchemaV1,
  Out = unknown,
  Context = unknown,
> extends CapabilityBase<In, Context> {
  /** An agent may not run this without a human approving it: agent calls get a handoff. */
  confirm?: boolean
  irreversible?: boolean
  handler: (input: StandardSchemaV1.InferOutput<In>, context: HandlerContext<Context>) => Out | Promise<Out>
}

export interface Query<
  In extends StandardSchemaV1 = StandardSchemaV1,
  Out = unknown,
  Context = unknown,
> extends QueryDefinition<In, Out, Context> {
  kind: "query"
  owner: Owner
  version: number
}

export interface Action<
  In extends StandardSchemaV1 = StandardSchemaV1,
  Out = unknown,
  Context = unknown,
> extends ActionDefinition<In, Out, Context> {
  kind: "action"
  owner: Owner
  version: number
  /** Set by `defineWorkflow`: the steps the server's engine runs instead of `handler`. */
  workflow?: WorkflowRun<StandardSchemaV1.InferOutput<In>, Out, Context>
}

// `any` is needed here: `unknown` would make handler parameters contravariant and reject every concrete capability.
// oxlint-disable-next-line typescript/no-explicit-any -- variance escape hatch, see comment above
export type Capability = Query<any, any, any> | Action<any, any, any>

const ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) {
    throw new TypeError(`Invalid capability id "${id}". Use dotted kebab-case, e.g. "account.change-password".`)
  }
  // Route SDK's own ids (`route.grant`, a ticket's capability) must never name an app's capability.
  if (id.startsWith("route.")) {
    throw new TypeError(`Capability id "${id}" is reserved: "route." ids belong to Route SDK. Choose another prefix.`)
  }
}

export function defineQuery<In extends StandardSchemaV1, Out, Context = unknown>(
  definition: QueryDefinition<In, Out, Context>,
): Query<In, Out, Context> {
  assertId(definition.id)
  return { ...definition, kind: "query", owner: definition.owner ?? "user", version: definition.version ?? 1 }
}

export function defineAction<In extends StandardSchemaV1, Out, Context = unknown>(
  definition: ActionDefinition<In, Out, Context>,
): Action<In, Out, Context> {
  assertId(definition.id)
  return { ...definition, kind: "action", owner: definition.owner ?? "user", version: definition.version ?? 1 }
}

/** Throw from a handler for an expected failure. Its code and message are returned to the caller. */
export class RouteError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = "RouteError"
    this.code = code
    this.status = status
  }
}
