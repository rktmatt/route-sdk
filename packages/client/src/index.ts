import {
  ACTOR_HEADER,
  DEFAULT_BASE_PATH,
  MANIFEST_PATH,
  type ActorKind,
  type ActResponse,
  type DiscoverEntry,
  type DiscoverResponse,
  type Manifest,
  type ProjectedEvent,
  type Surface,
} from "@route-sdk/core"
import { createAgent, type AgentComponent, type AgentStep } from "@ui-sdk/core/agent"
import { openLiveQuery, type LiveQuery } from "./live.ts"
import { createTabs, type Tabs } from "./tabs.ts"
import { openWorkflow, type WorkflowHandle } from "./workflows.ts"
import { registerWebMcp, type WebMcpOptions, type WebMcpRegistration } from "./webmcp.ts"

export { DEFAULT_BASE_PATH, MANIFEST_PATH }
export type { ActResponse, DiscoverEntry }

/** The actor a press runs as, from a UI SDK change `source`: a press made by an agent runs as the agent. */
export function actorFromSource(source: string | undefined): ActorKind {
  return source === "agent" ? "agent" : "user"
}
export type { LiveQuery } from "./live.ts"
export type { WorkflowHandle, WorkflowState } from "./workflows.ts"
export { getModelContext, type WebMcpOptions, type WebMcpRegistration } from "./webmcp.ts"

export type UiAgent = ReturnType<typeof createAgent>
type UiActResult = Awaited<ReturnType<UiAgent["act"]>>
type UiQueryResult = Awaited<ReturnType<UiAgent["query"]>>

/**
 * Client-side opener for a surface. `open()` waits for the surface's `data-surface` root to appear, so what the
 * opener returns is ignored, except a rejection. A promise that settles only on close, like Nuxt UI's
 * `overlay.open()`, is fine.
 */
export type SurfaceOpener = () => unknown

export interface SurfaceOpeners {
  modal?: SurfaceOpener
  embedded?: SurfaceOpener
}

export interface RouteRuntimeOptions {
  /** Same-origin base path of the server handler. Defaults to `/_route`. */
  basePath?: string
  /** Navigation for page surfaces. Defaults to a full page load. */
  navigate?: (href: string) => unknown
  /** Expose the agent bridge on `window.routeSdk`. Off by default. */
  exposeOnWindow?: boolean
  /** An existing UI SDK bridge. Created with `allow` when omitted. */
  ui?: UiAgent
  allow?: NonNullable<Parameters<typeof createAgent>[0]>["allow"]
  /** How long `open()` waits for a surface to mount. Defaults to 10s. */
  openTimeoutMs?: number
  fetch?: typeof fetch
  /**
   * Register capabilities and UI SDK's tools with the browser's agent through WebMCP, where the browser has it.
   * Off by default.
   */
  webmcp?: boolean | WebMcpOptions
}

/**
 * What the agent may learn about calls made on this page, by anyone.
 * Never carries input: a user's private entries stay private.
 */
export type RouteEvent =
  | {
      type: "handoff.requested"
      capability: string
      reason: "user-owned" | "confirm"
      /** With a server store: the workflow recording this handoff. */
      workflowId?: string
    }
  | { type: "handoff.opened"; capability: string; surface: string }
  /** The person finished a handoff, in this tab or any other, on any device. */
  | { type: "handoff.completed"; capability: string; workflowId: string }
  /** With `workflowId`, it came from the workflow's stream, with the agent's view of the output. */
  | { type: "action.completed"; capability: string; actor: ActorKind; output: unknown; workflowId?: string }
  | { type: "action.failed"; capability: string; actor: ActorKind; code: string; workflowId?: string }
  | AgentCall

/** One call an agent made through the bridge. Records what it touched, never what it typed. */
export interface AgentCall {
  type: "agent.called"
  method: "manifest" | "discover" | "open" | "snapshot" | "act" | "query" | "resume"
  /** Capability id, search text, or the refs of UI steps. */
  target?: string
  /** `ok`, `handoff`, `error`, or for UI steps `ok`, `ignored` (a change was canceled) or `failed`. */
  outcome: string
  ms: number
}

export type StepsActResult = UiActResult & {
  /** Steps whose change the page canceled: they ran, but nothing took effect. */
  ignored: { step: number; ref: string }[]
  /** Route events the steps caused, such as a press that handed off to the user. */
  events: RouteEvent[]
}

export interface OpenResult {
  capability: string
  surface: Surface
  /** UI SDK components the surface brought onto the page, to continue with `act({ steps })`. */
  components: AgentComponent[]
}

export type CapabilityActResult = ActResponse & { opened?: OpenResult }

/** The object an agent sees. It never runs anything as the user. */
export interface RouteAgent {
  manifest(): Promise<Manifest>
  discover(query?: string): Promise<DiscoverEntry[]>
  open(capabilityId: string): Promise<OpenResult>
  snapshot(): AgentComponent[]
  act(input: { steps: AgentStep[] }): Promise<StepsActResult>
  act(input: {
    capability: string
    input?: unknown
    idempotencyKey?: string
    /**
     * Open the surface on handoff. `"deferred"` returns the handoff first and opens on the next task,
     * for callers that a full page load would kill.
     */
    open?: boolean | "deferred"
    signal?: AbortSignal
  }): Promise<CapabilityActResult>
  query(input: { text?: string; within?: string; kind?: string }): Promise<UiQueryResult>
  /** A live query: the current result, then each update the server pushes. */
  query(input: { capability: string; input?: unknown; live: true }): LiveQuery
  query(input: { capability: string; input?: unknown; signal?: AbortSignal }): Promise<ActResponse>
  /**
   * Follow a workflow from where it is: its state so far, then each new event, as the agent sees them. Works after a
   * reload or on another device with the owner's session.
   */
  resume(input: { workflowId: string }): Promise<WorkflowHandle>
  /** UI SDK value changes on the page. */
  subscribe: UiAgent["subscribe"]
  /** Capability lifecycle events on the page. */
  onEvent(listener: (event: RouteEvent) => void): () => void
}

/** App-side runtime. Keep it out of the agent's reach: `call` can act as the user. */
export interface RouteRuntime {
  agent: RouteAgent
  readonly ui: UiAgent
  /** The WebMCP registration, when `webmcp` is on and this runs in a browser. */
  readonly webmcp: WebMcpRegistration | undefined
  call(
    kind: "action" | "query",
    capability: string,
    input: unknown,
    options: { actor: ActorKind; idempotencyKey?: string; signal?: AbortSignal },
  ): Promise<ActResponse>
  /** Subscribe to a live query as anyone, including the user. Keep it in app code, like `call`. */
  live(capability: string, input: unknown, options: { actor: ActorKind }): LiveQuery
  registerSurface(id: string, openers: SurfaceOpeners): () => void
  /**
   * The input an agent sent with a call that was handed off, minus secret fields, for the surface to
   * pre-fill. Taken once. It is the agent's proposal: validate it like any other user input.
   */
  takeDraft(capability: string): Record<string, unknown> | undefined
  /** Called when a draft arrives for a surface that is already on the page. */
  onDraft(listener: (capability: string) => void): () => void
}

export function createRouteRuntime(options: RouteRuntimeOptions = {}): RouteRuntime {
  const basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/$/, "")
  const fetchImpl = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const navigate = options.navigate ?? ((href: string) => window.location.assign(href))
  // A full page load would end a WebMCP call before it resolves.
  const navigatesInPlace = options.navigate !== undefined
  const openTimeoutMs = options.openTimeoutMs ?? 10_000
  // Created on first use: UI SDK's bridge must only exist in the browser, and this runtime also runs during SSR.
  let uiAgent: UiAgent | undefined = options.ui
  const ui = (): UiAgent => (uiAgent ??= createAgent(options.allow ? { allow: options.allow } : {}))
  const surfaces = new Map<string, SurfaceOpeners>()
  const listeners = new Set<(event: RouteEvent) => void>()
  const drafts = new Map<string, Record<string, unknown>>()
  // Workflow of each open handoff, by capability: the person's own call sends it back, which closes the handoff.
  const handoffWorkflows = new Map<string, string>()
  // Workflows this tab follows, as the agent. Their streams replace page-local events for calls inside them.
  const followed = new Map<string, Promise<WorkflowHandle | undefined>>()
  const connected = new Set<string>()
  let tabs: Tabs | undefined
  const draftListeners = new Set<(capability: string) => void>()
  let manifestPromise: Promise<Manifest> | undefined

  const emit = (event: RouteEvent): void => {
    for (const listener of listeners) listener(event)
  }

  async function readJson<T>(response: Response): Promise<T | undefined> {
    try {
      return (await response.json()) as T
    } catch {
      return undefined
    }
  }

  async function call(
    kind: "action" | "query",
    capability: string,
    input: unknown,
    { actor, idempotencyKey, signal }: { actor: ActorKind; idempotencyKey?: string; signal?: AbortSignal },
  ): Promise<ActResponse> {
    const workflowId = handoffWorkflows.get(capability)
    let body: ActResponse
    try {
      const response = await fetchImpl(`${basePath}/${kind === "action" ? "act" : "query"}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", [ACTOR_HEADER]: actor },
        body: JSON.stringify({ capability, input, idempotencyKey, workflowId }),
        ...(signal ? { signal } : {}),
      })
      body = (await readJson<ActResponse>(response)) ?? {
        status: "error",
        error: { code: "bad_response", message: `Unexpected response (HTTP ${response.status}).` },
      }
    } catch {
      body = signal?.aborted
        ? { status: "error", error: { code: "aborted", message: "The call was cancelled." } }
        : { status: "error", error: { code: "network_error", message: "The request did not reach the server." } }
    }

    // The workflow's stream reports this call, to every tab, with the agent's view of it.
    const streamed = workflowId !== undefined && connected.has(workflowId)
    if (kind === "action") {
      if (body.status === "ok") {
        if (!streamed) emit({ type: "action.completed", capability, actor, output: body.output })
      } else if (body.status === "error") {
        if (!streamed) emit({ type: "action.failed", capability, actor, code: body.error.code })
      } else {
        if (body.workflowId) {
          handoffWorkflows.set(body.capability, body.workflowId)
          follow(body.workflowId)
        }
        emit({
          type: "handoff.requested",
          capability: body.capability,
          reason: body.reason,
          ...(body.workflowId ? { workflowId: body.workflowId } : {}),
        })
      }
      if (body.status === "ok" && actor === "user") handoffWorkflows.delete(capability)
    }
    return body
  }

  function live(capability: string, input: unknown, { actor }: { actor: ActorKind }): LiveQuery {
    const url = `${basePath}/live/${encodeURIComponent(capability)}?input=${encodeURIComponent(JSON.stringify(input ?? {}))}`
    return openLiveQuery((signal) =>
      fetchImpl(url, {
        credentials: "same-origin",
        headers: { accept: "text/event-stream", [ACTOR_HEADER]: actor },
        signal,
      }),
    )
  }

  const workflowStream = (workflowId: string) => (signal: AbortSignal) =>
    fetchImpl(`${basePath}/workflows/${encodeURIComponent(workflowId)}/events`, {
      credentials: "same-origin",
      headers: { accept: "text/event-stream", [ACTOR_HEADER]: "agent" },
      signal,
    })

  function tabsOf(): Tabs {
    if (!tabs) {
      tabs = createTabs()
      tabs.onFollow((workflowId) => follow(workflowId, false))
    }
    return tabs
  }

  function onWorkflowEvent(workflowId: string, event: ProjectedEvent, isLive: boolean): void {
    const capability = event.capability
    if (!capability) return
    switch (event.type) {
      case "handoff.opened": {
        handoffWorkflows.set(capability, workflowId)
        if (!isLive) return
        // A handoff this tab didn't ask for, such as the next step of a resumed workflow: the focused tab opens it.
        const reason = event.data?.reason === "confirm" ? "confirm" : "user-owned"
        emit({ type: "handoff.requested", capability, reason, workflowId })
        if (tabsOf().hasFocus()) {
          open(capability)
            .then((opened) => emit({ type: "handoff.opened", capability, surface: opened.surface.id }))
            .catch(() => {})
        }
        return
      }
      case "handoff.completed":
        if (handoffWorkflows.get(capability) === workflowId) handoffWorkflows.delete(capability)
        if (isLive) emit({ type: "handoff.completed", capability, workflowId })
        return
      case "action.completed":
        if (isLive) {
          emit({
            type: "action.completed",
            capability,
            actor: event.actor.kind,
            output: event.data?.output,
            workflowId,
          })
        }
        return
      case "action.failed":
        if (isLive) {
          const code = event.data?.error?.code ?? "failed"
          emit({ type: "action.failed", capability, actor: event.actor.kind, code, workflowId })
        }
        return
      case "action.requested":
      case "workflow.started":
      case "workflow.completed":
      case "workflow.failed":
    }
  }

  /** Follow a workflow's stream in this tab, and ask the other tabs to follow it too. */
  function follow(workflowId: string, share = true): void {
    if (typeof window === "undefined" || followed.has(workflowId)) return
    if (share) tabsOf().follow(workflowId)
    let handle: WorkflowHandle | undefined
    const pending = openWorkflow(workflowId, workflowStream(workflowId), (event, isLive) => {
      onWorkflowEvent(workflowId, event, isLive)
      // Nothing more will happen: stop following.
      if (isLive && handle && (handle.state.status === "completed" || handle.state.status === "failed")) {
        handle.close()
        followed.delete(workflowId)
        connected.delete(workflowId)
      }
    })
      .then((opened) => {
        handle = opened
        connected.add(workflowId)
        return opened
      })
      .catch(() => {
        followed.delete(workflowId)
        return undefined
      })
    followed.set(workflowId, pending)
  }

  function manifest(): Promise<Manifest> {
    manifestPromise ??= fetchImpl(MANIFEST_PATH, { credentials: "same-origin" }).then(async (response) => {
      const body = await readJson<Manifest>(response)
      if (!response.ok || !body) {
        manifestPromise = undefined
        throw new Error(`Could not load ${MANIFEST_PATH} (HTTP ${response.status}).`)
      }
      return body
    })
    return manifestPromise
  }

  async function discover(query?: string): Promise<DiscoverEntry[]> {
    const url = query ? `${basePath}/capabilities?q=${encodeURIComponent(query)}` : `${basePath}/capabilities`
    const response = await fetchImpl(url, { credentials: "same-origin", headers: { [ACTOR_HEADER]: "agent" } })
    const body = await readJson<DiscoverResponse>(response)
    if (!response.ok || !body) throw new Error(`Discovery failed (HTTP ${response.status}).`)
    return body.capabilities
  }

  function surfaceSelector(id: string): string {
    return `[data-surface="${CSS.escape(id)}"]`
  }

  function waitForSurface(id: string): Promise<void> {
    const selector = surfaceSelector(id)
    if (document.querySelector(selector)) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector(selector)) return
        cleanup()
        resolve()
      })
      const timer = setTimeout(() => {
        cleanup()
        reject(
          new Error(
            `Surface "${id}" did not appear within ${openTimeoutMs}ms. Mark its root with data-surface="${id}".`,
          ),
        )
      }, openTimeoutMs)
      const cleanup = () => {
        observer.disconnect()
        clearTimeout(timer)
      }
      // Attributes too: a surface can be an element already on the page that gains `data-surface` when shown.
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-surface"],
      })
    })
  }

  const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

  async function open(capabilityId: string, known?: Surface[]): Promise<OpenResult> {
    const candidates = known ?? (await manifest()).capabilities.find((c) => c.id === capabilityId)?.surfaces
    if (!candidates?.length) throw new Error(`Capability "${capabilityId}" has no surface to open.`)

    const withOpener = candidates.find((s) => s.kind !== "page" && surfaces.get(s.id)?.[s.kind])
    const surface = withOpener ?? candidates.find((s) => s.href)
    if (!surface)
      throw new Error(`No surface of "${capabilityId}" can be opened here: register an opener or give it an href.`)

    // On-page only: a surface opened again brings back its components under the refs they had when it closed.
    const before = new Set(
      ui()
        .snapshot()
        .filter((c) => !c.offPage)
        .map((c) => c.ref),
    )
    const alreadyShown = document.querySelector(surfaceSelector(surface.id)) !== null

    if (!alreadyShown) {
      const opener = withOpener && withOpener.kind !== "page" ? surfaces.get(surface.id)?.[withOpener.kind] : undefined
      if (opener) {
        // Only a failure matters: the surface's root appearing is what says it opened.
        const failed = Promise.resolve()
          .then(opener)
          .then(() => new Promise<never>(() => {}))
        failed.catch(() => {})
        await Promise.race([waitForSurface(surface.id), failed])
      } else if (surface.href) {
        await navigate(surface.href)
        await waitForSurface(surface.id)
      } else throw new Error(`Surface "${surface.id}" has neither a registered opener nor an href.`)
      await nextFrame()
    }

    const onPage = ui()
      .snapshot()
      .filter((c) => !c.offPage && c.component !== "more")
    const appeared = onPage.filter((c) => !before.has(c.ref))
    return { capability: capabilityId, surface, components: appeared.length ? appeared : onPage }
  }

  async function actOnCapability(input: {
    capability: string
    input?: unknown
    idempotencyKey?: string
    open?: boolean | "deferred"
    signal?: AbortSignal
  }): Promise<CapabilityActResult> {
    const result = await call("action", input.capability, input.input ?? {}, {
      actor: "agent",
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    })
    if (result.status !== "handoff") return result
    // A workflow hands off one of its steps: open that step's surface. The draft only fits the capability called.
    const handedOff = result.capability
    if (handedOff === input.capability) await storeDraft(input.capability, input.input)
    if (input.open === false) return result
    if (input.open === "deferred") {
      setTimeout(() => {
        open(handedOff, result.surfaces)
          .then((opened) => emit({ type: "handoff.opened", capability: handedOff, surface: opened.surface.id }))
          .catch(() => {})
      }, 0)
      return result
    }

    const opened = await open(handedOff, result.surfaces)
    emit({ type: "handoff.opened", capability: handedOff, surface: opened.surface.id })
    return { ...result, opened }
  }

  async function storeDraft(capability: string, input: unknown): Promise<void> {
    if (typeof input !== "object" || input === null || Array.isArray(input)) return
    let secret: Set<string>
    try {
      secret = new Set((await manifest()).capabilities.find((c) => c.id === capability)?.secretFields ?? [])
    } catch {
      return // Without the manifest we can't tell which fields are secret: keep nothing.
    }
    const draft = Object.fromEntries(Object.entries(input).filter(([key]) => !secret.has(key)))
    if (!Object.keys(draft).length) return
    drafts.set(capability, draft)
    for (const listener of draftListeners) listener(capability)
  }

  /**
   * UI SDK reports a canceled change as a successful step with no `changes`, so compare what was asked
   * for with the value the component holds afterwards.
   */
  function wasIgnored(
    step: AgentStep | undefined,
    done: UiActResult["steps"][number],
    values: Record<string, unknown>,
  ): boolean {
    if (!step?.action.startsWith("set") || done.changes?.length) return false
    const entry = Object.entries(values).find(([key]) => key === done.ref || key.startsWith(`${done.ref} `))
    if (!entry) return true
    const [requested] = step.args ?? []
    const actual = entry[1]
    if (actual === requested) return false
    if (typeof requested !== "string" || typeof actual !== "string") return true
    // A choice may be named by its label ("Daily") while the component holds its value ("daily").
    const component = ui()
      .snapshot()
      .find((c) => c.ref === done.ref)
    const item = component?.items?.find((i) => i.label.toLowerCase() === requested.toLowerCase())
    return (item?.value ?? requested).toLowerCase() !== actual.toLowerCase()
  }

  async function actOnSteps(input: { steps: AgentStep[] }): Promise<StepsActResult> {
    const events: RouteEvent[] = []
    const stop = onEvent((event) => {
      if (event.type !== "agent.called") events.push(event)
    })
    try {
      const result = await ui().act(input)
      const ignored = result.steps
        .filter((done) => wasIgnored(input.steps[done.step], done, result.values))
        .map((done) => ({ step: done.step, ref: done.ref }))
      return { ...result, ignored, events }
    } finally {
      stop()
    }
  }

  function onEvent(listener: (event: RouteEvent) => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  /** Time a bridge call and report it as an `agent.called` event. */
  async function traced<T>(
    method: AgentCall["method"],
    target: string | undefined,
    run: () => Promise<T>,
    outcome: (value: T) => string,
  ): Promise<T> {
    const started = performance.now()
    const report = (result: string) =>
      emit({
        type: "agent.called",
        method,
        ...(target ? { target } : {}),
        outcome: result,
        ms: Math.round(performance.now() - started),
      })
    try {
      const value = await run()
      report(outcome(value))
      return value
    } catch (error) {
      report("error")
      throw error
    }
  }

  const responseOutcome = (response: ActResponse) => response.status
  const stepsTarget = (steps: AgentStep[]) => steps.map((step) => `${step.action} ${step.ref}`).join(", ")

  const agent: RouteAgent = {
    manifest: () => traced("manifest", undefined, manifest, () => "ok"),
    discover: (query) =>
      traced(
        "discover",
        query,
        () => discover(query),
        (found) => `${found.length} found`,
      ),
    open: (capabilityId) =>
      traced(
        "open",
        capabilityId,
        () => open(capabilityId),
        (opened) => `opened ${opened.surface.id}`,
      ),
    snapshot: () => {
      const components = ui().snapshot()
      emit({ type: "agent.called", method: "snapshot", outcome: `${components.length} components`, ms: 0 })
      return components
    },
    act: ((
      input:
        | { steps: AgentStep[] }
        | {
            capability: string
            input?: unknown
            idempotencyKey?: string
            open?: boolean | "deferred"
            signal?: AbortSignal
          },
    ) =>
      "steps" in input
        ? traced(
            "act",
            stepsTarget(input.steps),
            () => actOnSteps(input),
            (result) =>
              !result.ok
                ? "failed"
                : result.events.some((e) => e.type === "handoff.requested")
                  ? "handoff"
                  : result.ignored.length
                    ? "ignored"
                    : "ok",
          )
        : traced("act", input.capability, () => actOnCapability(input), responseOutcome)) as RouteAgent["act"],
    query: ((
      input:
        | { capability: string; input?: unknown; signal?: AbortSignal; live?: boolean }
        | { text?: string; within?: string; kind?: string },
    ) => {
      if ("capability" in input && input.live) {
        emit({ type: "agent.called", method: "query", target: input.capability, outcome: "live", ms: 0 })
        return live(input.capability, input.input, { actor: "agent" })
      }
      return "capability" in input
        ? traced(
            "query",
            input.capability,
            () =>
              call("query", input.capability, input.input ?? {}, {
                actor: "agent",
                ...(input.signal ? { signal: input.signal } : {}),
              }),
            responseOutcome,
          )
        : traced(
            "query",
            input.within ?? input.text ?? input.kind,
            () => ui().query(input),
            (found) => ("error" in found ? "error" : `${found.length} found`),
          )
    }) as RouteAgent["query"],
    resume: ({ workflowId }) =>
      traced(
        "resume",
        workflowId,
        () => {
          follow(workflowId)
          return openWorkflow(workflowId, workflowStream(workflowId))
        },
        (handle) => handle.state.status,
      ),
    subscribe: (listener) => ui().subscribe(listener),
    onEvent,
  }

  if (options.exposeOnWindow && typeof window !== "undefined") {
    Object.defineProperty(window, "routeSdk", { value: agent, configurable: true })
  }

  // Join the other tabs now: a tab that never calls anything must still hear which workflows to follow.
  if (typeof window !== "undefined") tabsOf()

  const webmcp =
    options.webmcp && typeof document !== "undefined"
      ? registerWebMcp(
          { agent, ui, discover: () => discover(), navigatesInPlace },
          options.webmcp === true ? {} : options.webmcp,
        )
      : undefined

  return {
    agent,
    get ui() {
      return ui()
    },
    webmcp,
    call,
    live,
    takeDraft(capability) {
      const draft = drafts.get(capability)
      drafts.delete(capability)
      return draft
    },
    onDraft(listener) {
      draftListeners.add(listener)
      return () => draftListeners.delete(listener)
    },
    registerSurface(id, openers) {
      surfaces.set(id, openers)
      return () => {
        if (surfaces.get(id) === openers) surfaces.delete(id)
      }
    },
  }
}

/** Convenience for pages that only need the agent bridge. */
export function createRouteAgent(options: RouteRuntimeOptions = {}): RouteAgent {
  return createRouteRuntime(options).agent
}
