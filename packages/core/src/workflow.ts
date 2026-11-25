import { defineAction, type Action, type ActionDefinition, type Capability, type HandlerContext } from "./define.ts"

type AnyQuery = Extract<Capability, { kind: "query" }>
type AnyAction = Extract<Capability, { kind: "action" }>
import type { StandardSchemaV1 } from "@standard-schema/spec"

/** What a capability's handler resolves with. */
export type OutputOf<C> = C extends { handler: (input: never, context: never) => infer R } ? Awaited<R> : never

/** What a capability's input schema accepts. */
export type InputOf<C> = C extends { input: infer S extends StandardSchemaV1 } ? StandardSchemaV1.InferInput<S> : never

/** The steps a workflow's `run` can take. Each call is one step, identified by its order. */
export interface WorkflowContext {
  readonly workflowId: string
  /** Run a query as the workflow's actor. */
  query<C extends AnyQuery>(capability: C, input: InputOf<C>): Promise<OutputOf<C>>
  /**
   * Run an action as the workflow's actor. An error result throws `WorkflowStepError`. If ownership hands it off,
   * the workflow suspends until the person's own call succeeds, as with `handoff`.
   */
  act<C extends AnyAction>(capability: C, input: InputOf<C>): Promise<OutputOf<C>>
  /** Give this step to the person, and suspend until their own call of the capability succeeds. Resolves with its output. */
  handoff<C extends AnyAction>(capability: C): Promise<OutputOf<C>>
}

export type WorkflowRun<In, Out, Context> = (
  input: In,
  wf: WorkflowContext,
  context: HandlerContext<Context>,
) => Promise<Out>

export interface WorkflowDefinition<
  In extends StandardSchemaV1 = StandardSchemaV1,
  Out = unknown,
  Context = unknown,
> extends Omit<ActionDefinition<In, Out, Context>, "handler"> {
  /**
   * The workflow. Called again from the start each time it resumes, with completed steps returning their
   * recorded output, so it must be deterministic given its step results (docs/design/006).
   */
  run: WorkflowRun<StandardSchemaV1.InferOutput<In>, Out, Context>
}

/** A step of a workflow returned an error. */
export class WorkflowStepError extends Error {
  readonly code: string
  readonly capability: string

  constructor(capability: string, code: string, message: string) {
    super(message)
    this.name = "WorkflowStepError"
    this.code = code
    this.capability = capability
  }
}

/**
 * An action made of steps, which may wait for the person. Runs on the server with an `ExecutionStore`
 * (docs/design/006).
 */
export function defineWorkflow<In extends StandardSchemaV1, Out, Context = unknown>(
  definition: WorkflowDefinition<In, Out, Context>,
): Action<In, Out, Context> {
  const { run, ...rest } = definition
  const fields: Record<string, { secret?: boolean } | undefined> = definition.fields ?? {}
  const secret = Object.keys(fields).filter((name) => fields[name]?.secret)
  if (secret.length) {
    // Resuming replays `run` with the input as recorded, and secrets are never recorded.
    throw new TypeError(
      `Workflow "${definition.id}" can't take secret input (${secret.join(", ")}): it is stored to resume.`,
    )
  }
  const action = defineAction<In, Out, Context>({
    ...rest,
    handler: () => {
      throw new Error(`Workflow "${definition.id}" runs through @route-sdk/server, which needs a store.`)
    },
  })
  return { ...action, workflow: run }
}

/** Whether a capability is a workflow. */
export function isWorkflow(
  capability: Capability,
): capability is AnyAction & { workflow: NonNullable<AnyAction["workflow"]> } {
  return capability.kind === "action" && typeof capability.workflow === "function"
}
