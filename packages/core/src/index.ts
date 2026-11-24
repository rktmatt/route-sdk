import type { StandardSchemaV1 } from "@standard-schema/spec"

export type { StandardSchemaV1 }

/** Who may perform a capability or workflow step. See docs/design/001 §6. */
export type Owner = "agent" | "user" | "shared" | "system"

/** Kinds of actor recorded in the execution store. */
export type ActorKind = "user" | "agent" | "system"

/** Audiences a history projection is computed for. */
export type Audience = ActorKind

/** How much of a value an agent may see afterwards. */
export type AgentVisibility = "status" | "summary" | "full"

export interface FieldPolicy {
  /** Redacted before persistence. Never reaches the store, logs or any projection. */
  secret?: boolean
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
  actor: ActorKind
}

export interface PolicyContext<Input> {
  principal: Principal
  input: Input
}

export interface HandlerContext<Context> {
  principal: Principal
  ctx: Context
}

interface CapabilityBase<In extends StandardSchemaV1, Context> {
  /** Stable, dotted id, e.g. `account.change-password`. */
  id: string
  description: string
  version?: number
  input: In
  fields?: Partial<Record<keyof StandardSchemaV1.InferOutput<In> & string, FieldPolicy>>
  /** Defaults to `"user"`: a new capability is closed to agents until opened. */
  owner?: Owner
  permission: (context: PolicyContext<StandardSchemaV1.InferOutput<In>>) => boolean | Promise<boolean>
  surfaces?: Surface[]
  /** Brand only; gives `Context` an inference site. */
  readonly __context?: Context
}

export interface QueryDefinition<In extends StandardSchemaV1 = StandardSchemaV1, Out = unknown, Context = unknown>
  extends CapabilityBase<In, Context> {
  /** Pushes updates to subscribers (replaces a separate `defineResource`). */
  live?: boolean
  handler: (input: StandardSchemaV1.InferOutput<In>, context: HandlerContext<Context>) => Out | Promise<Out>
}

export interface ActionDefinition<In extends StandardSchemaV1 = StandardSchemaV1, Out = unknown, Context = unknown>
  extends CapabilityBase<In, Context> {
  /** Ask a human to approve before execution. */
  confirm?: boolean
  irreversible?: boolean
  handler: (input: StandardSchemaV1.InferOutput<In>, context: HandlerContext<Context>) => Out | Promise<Out>
}

export interface Query<In extends StandardSchemaV1 = StandardSchemaV1, Out = unknown, Context = unknown>
  extends QueryDefinition<In, Out, Context> {
  kind: "query"
  owner: Owner
}

export interface Action<In extends StandardSchemaV1 = StandardSchemaV1, Out = unknown, Context = unknown>
  extends ActionDefinition<In, Out, Context> {
  kind: "action"
  owner: Owner
}

export type Capability = Query<any, any, any> | Action<any, any, any>

const ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) {
    throw new TypeError(`Invalid capability id "${id}". Use dotted kebab-case, e.g. "account.change-password".`)
  }
}

export function defineQuery<In extends StandardSchemaV1, Out, Context = unknown>(
  definition: QueryDefinition<In, Out, Context>,
): Query<In, Out, Context> {
  assertId(definition.id)
  return { ...definition, kind: "query", owner: definition.owner ?? "user" }
}

export function defineAction<In extends StandardSchemaV1, Out, Context = unknown>(
  definition: ActionDefinition<In, Out, Context>,
): Action<In, Out, Context> {
  assertId(definition.id)
  return { ...definition, kind: "action", owner: definition.owner ?? "user" }
}
