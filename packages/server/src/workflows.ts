import {
  createEvent,
  hasSecretOutput,
  isWorkflow,
  readProjected,
  RouteError,
  WorkflowStepError,
  type ActorKind,
  type ActResponse,
  type Capability,
  type EventActor,
  type ExecutionStore,
  type PendingEvent,
  type Principal,
  type ProjectedEvent,
  type WorkflowContext,
} from "@route-sdk/core"

type Handoff = Extract<ActResponse, { status: "handoff" }>

/** A handoff waiting for the person. `step` is set when a defined workflow opened it. */
export interface OpenHandoff {
  capability: string
  reason: Handoff["reason"]
  step?: number
}

/** What a step of a defined workflow recorded, by its position. */
export type StepRecord =
  | { capability: string; output: unknown }
  | { capability: string; error: { code: string; message: string } }

/** A workflow as the engine folds it from its events, read as `system`. Checkpoints store exactly this. */
export interface EngineState {
  /** The user whose session started it. */
  owner?: string
  /** The capability of its first event: what an agent's grant must cover to read or continue it. */
  root?: string
  /** Set for a defined workflow, by `workflow.started`. `grant` is the grant an agent started it under. */
  workflow?: { capability: string; input: unknown; actor: ActorKind; grant?: string }
  /** Each finished step, by position: its capability, and its output or error. Replayed on resume. */
  steps: Record<number, StepRecord>
  open: OpenHandoff[]
  done: boolean
}

const emptyState = (): EngineState => ({ steps: {}, open: [], done: false })

const stepOf = (key: string | undefined, suffix: string): number | undefined => {
  const match = key ? new RegExp(`^step:(\\d+):${suffix}$`).exec(key) : null
  return match ? Number(match[1]) : undefined
}

/** Apply one event. Events come in `seq` order, read as `system`. */
function fold(state: EngineState, event: ProjectedEvent, first: boolean): EngineState {
  const next: EngineState = { ...state, steps: { ...state.steps }, open: [...state.open] }
  if (first) {
    // An agent's id names its grant; the workflow belongs to the user it acted for.
    const owner = event.actor.kind === "agent" ? event.actor.onBehalfOf : event.actor.id
    if (owner) next.owner = owner
    if (event.capability) next.root = event.capability
  }
  switch (event.type) {
    case "workflow.started":
      if (event.capability) {
        const grant = event.actor.kind === "agent" ? event.actor.id : undefined
        next.workflow = {
          capability: event.capability,
          input: event.data?.input ?? {},
          actor: event.actor.kind,
          ...(grant ? { grant } : {}),
        }
      }
      break
    case "action.completed": {
      const step = stepOf(event.idempotencyKey, "completed")
      if (step !== undefined && event.capability) {
        next.steps[step] = { capability: event.capability, output: event.data?.output ?? null }
      }
      break
    }
    case "action.failed": {
      const step = stepOf(event.idempotencyKey, "failed")
      const error = event.data?.error
      if (step !== undefined && event.capability && error) next.steps[step] = { capability: event.capability, error }
      break
    }
    case "handoff.opened": {
      const step = stepOf(event.idempotencyKey, "handoff")
      const reason = event.data?.reason === "confirm" ? "confirm" : "user-owned"
      if (event.capability) {
        next.open.push({ capability: event.capability, reason, ...(step !== undefined ? { step } : {}) })
      }
      break
    }
    case "handoff.completed": {
      const index = next.open.findIndex((open) => open.capability === event.capability)
      if (index >= 0) next.open.splice(index, 1)
      break
    }
    case "workflow.completed":
    case "workflow.failed":
      next.done = true
      break
    case "action.requested":
      break
  }
  return next
}

/**
 * Fold events, read as `system` and in `seq` order, the way the engine does: from `from` (a checkpoint) or from
 * nothing. Read-only tooling such as the inspector uses it to check what the engine would resume from.
 */
export function foldWorkflow(
  events: Iterable<ProjectedEvent>,
  from?: { state: EngineState; seq: number },
): { state: EngineState; seq: number } {
  let state = from ? structuredClone(from.state) : emptyState()
  let seq = from?.seq ?? 0
  for (const event of events) {
    if (event.seq <= seq) continue
    state = fold(state, event, event.seq === 1)
    seq = event.seq
  }
  return { state, seq }
}

/** Who did it, as an event records it. An agent has no id of its own yet: record whose session it used. */
export function actorOf(principal: Principal): EventActor {
  if (principal.actor === "agent") {
    return {
      kind: "agent",
      ...(principal.grant ? { id: principal.grant.id } : {}),
      ...(principal.userId ? { onBehalfOf: principal.userId } : {}),
    }
  }
  return { kind: principal.actor, ...(principal.userId ? { id: principal.userId } : {}) }
}

/** The store failed: nothing more can be recorded. */
export class StoreError extends Error {
  override readonly cause: unknown
  constructor(cause: unknown) {
    super("The execution store failed.")
    this.name = "StoreError"
    this.cause = cause
  }
}

/** The workflow's code no longer matches its history: step `n` was another capability. */
class WorkflowChanged extends Error {
  constructor(workflow: string, n: number, was: string, now: string) {
    super(
      `Workflow "${workflow}" changed while it ran: step ${n} was "${was}" and is now "${now}". It can't resume on ` +
        "this code; start it again.",
    )
  }
}

/** Thrown through `run` when a step waits for the person. */
class Suspended {
  constructor(readonly response: Handoff) {}
}

export interface EngineDeps<Context> {
  store: ExecutionStore
  capabilities: ReadonlyMap<string, Capability>
  /** Authorize, validate and run one capability. Never throws. */
  evaluate(capability: Capability, principal: Principal, ctx: Context, input: unknown): Promise<[number, ActResponse]>
  /** After a step's action completes, as `/act` does. */
  completed(capability: Capability, principal: Principal): void
  onError(error: unknown, capability: Capability): void
  /** Whether a user's grant is still active. Without it, a workflow an agent started resumes whatever its grant. */
  grantActive?(userId: string, grantId: string): Promise<boolean>
}

export interface WorkflowEngine<Context> {
  start(
    workflowId: string,
    definition: Capability,
    principal: Principal,
    ctx: Context,
    input: unknown,
  ): Promise<[number, ActResponse]>
  handBack(
    workflowId: string,
    capability: Capability,
    principal: Principal,
    ctx: Context,
    output: unknown,
  ): Promise<void>
  openHandoff(workflowId: string, capability: Capability, reason: Handoff["reason"]): Promise<Handoff>
  hasOpenHandoff(workflowId: string, capability: string): Promise<boolean>
  ownerOf(workflowId: string): Promise<{ exists: boolean; owner?: string; root?: string }>
}

export function createWorkflowEngine<Context>(deps: EngineDeps<Context>): WorkflowEngine<Context> {
  const { store } = deps

  async function append(workflowId: string, events: PendingEvent[]): Promise<ProjectedEvent[]> {
    try {
      return await store.append(workflowId, events)
    } catch (error) {
      throw new StoreError(error)
    }
  }

  /** The workflow's state: its latest checkpoint, then the events after it. `seq` is 0 for an unknown workflow. */
  async function load(workflowId: string): Promise<{ state: EngineState; seq: number }> {
    try {
      const checkpoint = await store.latest(workflowId)
      let state = (checkpoint?.state as EngineState | undefined) ?? emptyState()
      let seq = checkpoint?.seq ?? 0
      for await (const event of readProjected(store, workflowId, { audience: "system", after: seq })) {
        state = fold(state, event, event.seq === 1)
        seq = event.seq
      }
      return { state, seq }
    } catch (error) {
      throw new StoreError(error)
    }
  }

  /**
   * A running workflow: appends go through `record`, which keeps the folded state and seq current, so a
   * checkpoint is always the state as of its seq.
   */
  function session(workflowId: string, loaded: { state: EngineState; seq: number }) {
    let { state, seq } = loaded
    return {
      get state() {
        return state
      },
      async record(events: PendingEvent[]) {
        for (const event of await append(workflowId, events)) {
          state = fold(state, event, event.seq === 1)
          seq = Math.max(seq, event.seq)
        }
      },
      async checkpoint() {
        try {
          await store.checkpoint(workflowId, { seq, state })
        } catch (error) {
          throw new StoreError(error)
        }
      },
    }
  }

  /**
   * Open a handoff for the person, unless one is already open for that capability. Returns the 202 body.
   * `into` records through a running workflow's session; by default the workflow is loaded and appended to directly.
   */
  async function openHandoff(
    workflowId: string,
    capability: Capability,
    reason: Handoff["reason"],
    step?: number,
    into?: { state: EngineState; record: (events: PendingEvent[]) => Promise<void> },
  ): Promise<Handoff> {
    const target = into ?? {
      state: (await load(workflowId)).state,
      record: async (events: PendingEvent[]) => void (await append(workflowId, events)),
    }
    const owner = target.state.owner
    if (!target.state.open.some((open) => open.capability === capability.id)) {
      await target.record([
        createEvent({
          workflowId,
          type: "handoff.opened",
          // The person owns the step now.
          actor: { kind: "user", ...(owner ? { id: owner } : {}) },
          capability,
          data: { reason },
          ...(step !== undefined ? { idempotencyKey: `step:${step}:handoff` } : {}),
        }),
      ])
    }
    return { status: "handoff", reason, capability: capability.id, surfaces: capability.surfaces ?? [], workflowId }
  }

  /** Run a defined workflow from the start, replaying completed steps. */
  async function execute(workflowId: string, principal: Principal, ctx: Context): Promise<[number, ActResponse]> {
    const current = session(workflowId, await load(workflowId))
    const started = current.state.workflow
    const definition = started ? deps.capabilities.get(started.capability) : undefined
    if (!started || !definition || !isWorkflow(definition)) {
      return [404, { status: "error", error: { code: "unknown_workflow", message: "No workflow to run." } }]
    }
    if (current.state.done) {
      return [409, { status: "error", error: { code: "workflow_done", message: "This workflow has finished." } }]
    }
    const actor = actorOf(principal)
    const workflowName = definition.id
    let next = 0

    async function step(capability: Capability, input: unknown, forceHandoff: boolean): Promise<unknown> {
      if (hasSecretOutput(capability)) {
        // A step's output is replayed from history on resume, and history never holds a secret.
        throw new TypeError(
          `Workflow "${workflowName}" can't use "${capability.id}" as a step: its output is secret, and steps are ` +
            "replayed from history. Do the work that needs the secret inside one action, or return a reference to it.",
        )
      }
      const n = next++
      const recorded = current.state.steps[n]
      const waiting = current.state.open.find((open) => open.step === n)
      // Steps match by position: a step recorded as another capability means the code changed under it.
      const was = recorded?.capability ?? waiting?.capability
      if (was !== undefined && was !== capability.id) throw new WorkflowChanged(workflowName, n, was, capability.id)
      if (recorded) {
        // Replayed, failure included: a failed step never runs twice.
        if ("error" in recorded) throw new WorkflowStepError(capability.id, recorded.error.code, recorded.error.message)
        return recorded.output
      }
      if (waiting) {
        throw new Suspended({
          status: "handoff",
          reason: waiting.reason,
          capability: capability.id,
          surfaces: capability.surfaces ?? [],
          workflowId,
        })
      }

      let reason: Handoff["reason"] = "user-owned"
      if (!forceHandoff) {
        await current.record([
          createEvent({
            workflowId,
            type: "action.requested",
            actor,
            capability,
            data: { input: input ?? {} },
            idempotencyKey: `step:${n}:requested`,
          }),
        ])
        const [, response] = await deps.evaluate(capability, principal, ctx, input)
        if (response.status === "ok") {
          await current.record([
            createEvent({
              workflowId,
              type: "action.completed",
              actor,
              capability,
              data: { output: response.output },
              idempotencyKey: `step:${n}:completed`,
            }),
          ])
          await current.checkpoint()
          if (capability.kind === "action") deps.completed(capability, principal)
          return response.output
        }
        if (response.status === "error") {
          await current.record([
            createEvent({
              workflowId,
              type: "action.failed",
              actor,
              capability,
              data: { error: { code: response.error.code, message: response.error.message } },
              idempotencyKey: `step:${n}:failed`,
            }),
          ])
          throw new WorkflowStepError(capability.id, response.error.code, response.error.message)
        }
        reason = response.reason
      }

      const handoff = await openHandoff(workflowId, capability, reason, n, current)
      await current.checkpoint()
      throw new Suspended(handoff)
    }

    const wf: WorkflowContext = {
      workflowId,
      query: (capability, input) => step(capability, input, false) as never,
      act: (capability, input) => step(capability, input, false) as never,
      handoff: (capability) => step(capability, undefined, true) as never,
    }

    const finish = async (type: "workflow.completed" | "workflow.failed", data: object) => {
      await current.record([
        createEvent({ workflowId, type, actor, capability: definition, data, idempotencyKey: `workflow:${type}` }),
      ])
      await current.checkpoint()
    }

    try {
      const output = await definition.workflow(started.input, wf, { principal, ctx })
      await finish("workflow.completed", { output: output ?? null })
      return [200, { status: "ok", output: output ?? null }]
    } catch (error) {
      if (error instanceof Suspended) return [202, error.response]
      if (error instanceof StoreError) throw error
      let failure: [number, { code: string; message: string }]
      if (error instanceof WorkflowStepError) failure = [409, { code: error.code, message: error.message }]
      else if (error instanceof WorkflowChanged) failure = [409, { code: "workflow_changed", message: error.message }]
      else if (error instanceof RouteError) failure = [error.status, { code: error.code, message: error.message }]
      else {
        deps.onError(error, definition)
        failure = [500, { code: "internal_error", message: "The workflow failed." }]
      }
      await finish("workflow.failed", { error: failure[1] })
      return [failure[0], { status: "error", error: failure[1] }]
    }
  }

  /** Start a defined workflow whose input is already validated. */
  async function start(
    workflowId: string,
    definition: Capability,
    principal: Principal,
    ctx: Context,
    input: unknown,
  ): Promise<[number, ActResponse]> {
    const { state, seq } = await load(workflowId)
    if (seq > 0 && state.workflow) {
      return [409, { status: "error", error: { code: "workflow_exists", message: "This workflow already started." } }]
    }
    await append(workflowId, [
      createEvent({
        workflowId,
        type: "workflow.started",
        actor: actorOf(principal),
        capability: definition,
        data: { input },
        idempotencyKey: "workflow:started",
      }),
    ])
    return execute(workflowId, principal, ctx)
  }

  /**
   * The person's own call of a handed-off capability succeeded: close the handoff, and resume the workflow if it is
   * a defined one. Resuming runs as the actor that started it, with the person's session.
   */
  async function handBack(
    workflowId: string,
    capability: Capability,
    principal: Principal,
    ctx: Context,
    output: unknown,
  ): Promise<void> {
    const { state } = await load(workflowId)
    const open = state.open.find((handoff) => handoff.capability === capability.id)
    if (!open) return
    const actor = actorOf(principal)
    const step = open.step
    await append(workflowId, [
      createEvent({
        workflowId,
        type: "action.completed",
        actor,
        capability,
        data: { output },
        ...(step !== undefined ? { idempotencyKey: `step:${step}:completed` } : {}),
      }),
      createEvent({
        workflowId,
        type: "handoff.completed",
        actor,
        capability,
        ...(step !== undefined ? { idempotencyKey: `step:${step}:handed-back` } : {}),
      }),
    ])
    if (state.workflow && !state.done) {
      const { grant } = state.workflow
      if (grant && state.owner && deps.grantActive && !(await deps.grantActive(state.owner, grant))) {
        // The person took the agent's power back: its plan doesn't go on.
        const definition = deps.capabilities.get(state.workflow.capability)
        if (definition) {
          await append(workflowId, [
            createEvent({
              workflowId,
              type: "workflow.failed",
              actor: { kind: "system" },
              capability: definition,
              data: { error: { code: "grant_revoked", message: "The agent's grant ended before the workflow did." } },
              idempotencyKey: "workflow:workflow.failed",
            }),
          ])
        }
        return
      }
      const [status, response] = await execute(workflowId, { ...principal, actor: state.workflow.actor }, ctx)
      if (status >= 500 && response.status === "error") {
        const definition = deps.capabilities.get(state.workflow.capability)
        if (definition) deps.onError(new Error(`Workflow ${workflowId} failed on resume.`), definition)
      }
    }
  }

  /** Whether `workflowId` has a handoff open for `capability`. */
  async function hasOpenHandoff(workflowId: string, capability: string): Promise<boolean> {
    const { state } = await load(workflowId)
    return state.open.some((open) => open.capability === capability)
  }

  /** The user who owns the workflow, or undefined when it doesn't exist or nobody signed in started it; and its root. */
  async function ownerOf(workflowId: string): Promise<{ exists: boolean; owner?: string; root?: string }> {
    const { state, seq } = await load(workflowId)
    return {
      exists: seq > 0,
      ...(state.owner ? { owner: state.owner } : {}),
      ...(state.root ? { root: state.root } : {}),
    }
  }

  // One run at a time per workflow: two resumes at once would both run the next step. In this process through
  // `running`; across instances through the store's lock, when it has one (review 4.11, 7.2).
  const running = new Map<string, Promise<unknown>>()
  function exclusive<T>(workflowId: string, run: () => Promise<T>): Promise<T> {
    const previous = running.get(workflowId) ?? Promise.resolve()
    const lock = store.exclusive?.bind(store)
    const locked = lock ? () => lock(workflowId, run) : run
    const current = previous.then(locked, locked)
    const settled = current.then(
      () => undefined,
      () => undefined,
    )
    running.set(workflowId, settled)
    void settled.then(() => {
      if (running.get(workflowId) === settled) running.delete(workflowId)
    })
    return current
  }

  return {
    start: (workflowId, ...rest) => exclusive(workflowId, () => start(workflowId, ...rest)),
    handBack: (workflowId, ...rest) => exclusive(workflowId, () => handBack(workflowId, ...rest)),
    openHandoff: (workflowId, capability, reason) =>
      exclusive(workflowId, () => openHandoff(workflowId, capability, reason)),
    hasOpenHandoff,
    ownerOf,
  }
}
