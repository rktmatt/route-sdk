import {
  ACTOR_HEADER,
  DEFAULT_BASE_PATH,
  MANIFEST_PATH,
  type ActorKind,
  type ActResponse,
  type DiscoverEntry,
  type DiscoverResponse,
  type Manifest,
  type Surface,
} from "@route-sdk/core"
import { createAgent, type AgentComponent, type AgentStep } from "@ui-sdk/core/agent"

export type { ActResponse, DiscoverEntry }

export type UiAgent = ReturnType<typeof createAgent>
type UiActResult = Awaited<ReturnType<UiAgent["act"]>>
type UiQueryResult = Awaited<ReturnType<UiAgent["query"]>>

/** Client-side opener for a surface. Resolves once the surface is mounted. */
export type SurfaceOpener = () => unknown | Promise<unknown>

export interface SurfaceOpeners {
  modal?: SurfaceOpener
  embedded?: SurfaceOpener
}

export interface RouteRuntimeOptions {
  /** Same-origin base path of the server handler. Defaults to `/_route`. */
  basePath?: string
  /** Navigation for page surfaces. Defaults to a full page load. */
  navigate?: (href: string) => unknown | Promise<unknown>
  /** Expose the agent bridge on `window.routeSdk`. Off by default. */
  exposeOnWindow?: boolean
  /** An existing UI SDK bridge. Created with `allow` when omitted. */
  ui?: UiAgent
  allow?: NonNullable<Parameters<typeof createAgent>[0]>["allow"]
  /** How long `open()` waits for a surface to mount. Defaults to 10s. */
  openTimeoutMs?: number
  fetch?: typeof fetch
}

/**
 * What the agent may learn about calls made on this page, by anyone.
 * Never carries input: a user's private entries stay private.
 */
export type RouteEvent =
  | { type: "handoff.opened"; capability: string; surface: string }
  | { type: "action.completed"; capability: string; actor: ActorKind; output: unknown }
  | { type: "action.failed"; capability: string; actor: ActorKind; code: string }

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
  act(input: { steps: AgentStep[] }): Promise<UiActResult>
  act(input: { capability: string; input?: unknown; idempotencyKey?: string; open?: boolean }): Promise<CapabilityActResult>
  query(input: { text?: string; within?: string; kind?: string }): Promise<UiQueryResult>
  query(input: { capability: string; input?: unknown }): Promise<ActResponse>
  /** UI SDK value changes on the page. */
  subscribe: UiAgent["subscribe"]
  /** Capability lifecycle events on the page. */
  onEvent(listener: (event: RouteEvent) => void): () => void
}

/** App-side runtime. Keep it out of the agent's reach: `call` can act as the user. */
export interface RouteRuntime {
  agent: RouteAgent
  readonly ui: UiAgent
  call(
    kind: "action" | "query",
    capability: string,
    input: unknown,
    options: { actor: ActorKind; idempotencyKey?: string },
  ): Promise<ActResponse>
  registerSurface(id: string, openers: SurfaceOpeners): () => void
}

export function createRouteRuntime(options: RouteRuntimeOptions = {}): RouteRuntime {
  const basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/$/, "")
  const fetchImpl = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const navigate = options.navigate ?? ((href: string) => window.location.assign(href))
  const openTimeoutMs = options.openTimeoutMs ?? 10_000
  // Created on first use: UI SDK's bridge must only exist in the browser, and this runtime also runs during SSR.
  let uiAgent: UiAgent | undefined = options.ui
  const ui = (): UiAgent => (uiAgent ??= createAgent(options.allow ? { allow: options.allow } : {}))
  const surfaces = new Map<string, SurfaceOpeners>()
  const listeners = new Set<(event: RouteEvent) => void>()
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
    { actor, idempotencyKey }: { actor: ActorKind; idempotencyKey?: string },
  ): Promise<ActResponse> {
    let body: ActResponse
    try {
      const response = await fetchImpl(`${basePath}/${kind === "action" ? "act" : "query"}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", [ACTOR_HEADER]: actor },
        body: JSON.stringify({ capability, input, idempotencyKey }),
      })
      body = (await readJson<ActResponse>(response)) ?? {
        status: "error",
        error: { code: "bad_response", message: `Unexpected response (HTTP ${response.status}).` },
      }
    } catch {
      body = { status: "error", error: { code: "network_error", message: "The request did not reach the server." } }
    }

    if (kind === "action") {
      if (body.status === "ok") emit({ type: "action.completed", capability, actor, output: body.output })
      else if (body.status === "error") emit({ type: "action.failed", capability, actor, code: body.error.code })
    }
    return body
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
        reject(new Error(`Surface "${id}" did not appear within ${openTimeoutMs}ms. Mark its root with data-surface="${id}".`))
      }, openTimeoutMs)
      const cleanup = () => {
        observer.disconnect()
        clearTimeout(timer)
      }
      observer.observe(document.documentElement, { childList: true, subtree: true })
    })
  }

  const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

  async function open(capabilityId: string, known?: Surface[]): Promise<OpenResult> {
    const candidates = known ?? (await manifest()).capabilities.find((c) => c.id === capabilityId)?.surfaces
    if (!candidates?.length) throw new Error(`Capability "${capabilityId}" has no surface to open.`)

    const withOpener = candidates.find((s) => s.kind !== "page" && surfaces.get(s.id)?.[s.kind])
    const surface = withOpener ?? candidates.find((s) => s.href)
    if (!surface) throw new Error(`No surface of "${capabilityId}" can be opened here: register an opener or give it an href.`)

    const before = new Set(ui().snapshot().map((c) => c.ref))
    const alreadyShown = document.querySelector(surfaceSelector(surface.id)) !== null

    if (!alreadyShown) {
      const opener = withOpener && withOpener.kind !== "page" ? surfaces.get(surface.id)?.[withOpener.kind] : undefined
      await (opener ? opener() : navigate(surface.href!))
      await waitForSurface(surface.id)
      await nextFrame()
    }

    const onPage = ui().snapshot().filter((c) => !c.offPage && c.component !== "more")
    const appeared = onPage.filter((c) => !before.has(c.ref))
    return { capability: capabilityId, surface, components: appeared.length ? appeared : onPage }
  }

  async function actOnCapability(input: {
    capability: string
    input?: unknown
    idempotencyKey?: string
    open?: boolean
  }): Promise<CapabilityActResult> {
    const result = await call("action", input.capability, input.input ?? {}, {
      actor: "agent",
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    })
    if (result.status !== "handoff" || input.open === false) return result

    const opened = await open(input.capability, result.surfaces)
    emit({ type: "handoff.opened", capability: input.capability, surface: opened.surface.id })
    return { ...result, opened }
  }

  const agent: RouteAgent = {
    manifest,
    discover,
    open: (capabilityId) => open(capabilityId),
    snapshot: () => ui().snapshot(),
    act: ((input: { steps: AgentStep[] } | { capability: string }) =>
      "steps" in input ? ui().act(input) : actOnCapability(input)) as RouteAgent["act"],
    query: ((input: { capability: string; input?: unknown } | { text?: string; within?: string; kind?: string }) =>
      "capability" in input
        ? call("query", input.capability, input.input ?? {}, { actor: "agent" })
        : ui().query(input)) as RouteAgent["query"],
    subscribe: (listener) => ui().subscribe(listener),
    onEvent(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }

  if (options.exposeOnWindow && typeof window !== "undefined") {
    Object.defineProperty(window, "routeSdk", { value: agent, configurable: true })
  }

  return {
    agent,
    get ui() {
      return ui()
    },
    call,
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
