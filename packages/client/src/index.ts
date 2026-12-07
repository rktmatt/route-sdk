import {
  ACTOR_HEADER,
  DEFAULT_BASE_PATH,
  GRANT_CAPABILITY,
  GRANT_HEADER,
  MANIFEST_PATH,
  scopeMatches,
  summarize,
  TICKET_HEADER,
  WORKFLOW_PARAM,
  type ActorKind,
  type ActResponse,
  type DiscoverEntry,
  type DiscoverResponse,
  type GrantView,
  type Manifest,
  type ProjectedEvent,
  type Surface,
} from "@route-sdk/core"
import { createAgent, type AgentComponent, type AgentStep } from "@ui-sdk/core/agent"
import { defaultGrantPrompt, grantRequest, grantStorage, type GrantPrompt, type HeldGrant } from "./grants.ts"
import { openLiveQuery, type LiveQuery } from "./live.ts"
import { createTabs, type Tabs } from "./tabs.ts"
import { openWorkflow, type WorkflowHandle } from "./workflows.ts"
import { registerWebMcp, type WebMcpOptions, type WebMcpRegistration } from "./webmcp.ts"

export { DEFAULT_BASE_PATH, MANIFEST_PATH }
export type { ActResponse, DiscoverEntry }

/**
 * The actor a press runs as, from a UI SDK change `source`. `"agent"` runs as the agent; a person's input
 * (`"mouse"`, `"keyboard"`, …) as the user. No source, or `"programmatic"` (what UI SDK reports after an `await`),
 * gives `undefined`: `runtime.call` then decides, as the agent while an agent's steps are running.
 */
export function actorFromSource(source: string | undefined): ActorKind | undefined {
  if (source === "agent") return "agent"
  if (source === undefined || source === "programmatic") return undefined
  return "user"
}
export { followLive, type LiveQuery } from "./live.ts"
export { invalidateOnAction, routeQueryKey } from "./invalidate.ts"
export { defaultGrantPrompt, type GrantDecision, type GrantPrompt, type GrantRequest } from "./grants.ts"
export type { GrantView }
export type { WorkflowHandle } from "./workflows.ts"
export type { WorkflowState } from "@route-sdk/core"
export { getModelContext, type WebMcpOptions, type WebMcpRegistration } from "./webmcp.ts"

const GRANT_CODES = new Set(["grant_required", "grant_invalid", "grant_scope"])
/** How long a scope the person refused isn't asked for again in this page. */
const REFUSAL_COOLDOWN_MS = 10 * 60_000

const GRANT_DENIED: ActResponse = {
  status: "error",
  error: { code: "grant_denied", message: "The person didn't approve this agent for this capability." },
}
const errorCode = (response: ActResponse): string | undefined =>
  response.status === "error" ? response.error.code : undefined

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
  /** Same-origin path of the manifest. Defaults to `/.well-known/agent-capabilities.json`. */
  manifestPath?: string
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
  /**
   * Asks the person to approve an agent, when the server has delegation grants on. Defaults to a built-in dialog
   * drawn inside `data-agent-confirm`. Resolve with null when they refuse.
   */
  connect?: GrantPrompt
  /**
   * The agent's name in the grant dialog. A string is used when the agent gives none, and the dialog shows a name the
   * agent gives as its own claim, since nothing in the page can check it. A function decides the name whatever the
   * agent says, such as for an app's own assistant: `() => "Acme Assistant"`. Defaults to `"Browser agent"`.
   */
  agentName?: string | ((claimed: string | undefined) => string)
  /**
   * Milliseconds to wait before reconnecting a live query or a workflow stream that dropped, by attempt (from 0).
   * Defaults to 1 second, doubling up to 30.
   */
  reconnectDelay?: (attempt: number) => number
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
  /**
   * The surface of an open handoff left the page before the person's call succeeded: they closed it, or clicked
   * outside it. The handoff stays open on the server: open it again to continue.
   */
  | { type: "handoff.dismissed"; capability: string; surface: string; workflowId?: string }
  /** The person finished a handoff, in this tab or any other, on any device. */
  | { type: "handoff.completed"; capability: string; workflowId: string }
  /**
   * `output` is what the agent may see of it, as in stored history: for the person's calls, none, a summary, or the
   * output without its secret keys, by the manifest's `output` policy. With `workflowId`, it came from the
   * workflow's stream.
   */
  | { type: "action.completed"; capability: string; actor: ActorKind; output: unknown; workflowId?: string }
  | { type: "action.failed"; capability: string; actor: ActorKind; code: string; workflowId?: string }
  /** The person approved a delegation grant. */
  | { type: "grant.approved"; grant: GrantView }
  /** The person refused one. */
  | { type: "grant.denied"; scopes: string[] }
  | AgentCall

/** One call an agent made through the bridge. Records what it touched, never what it typed. */
export interface AgentCall {
  type: "agent.called"
  method: "manifest" | "discover" | "open" | "snapshot" | "act" | "query" | "resume" | "connect" | "disconnect"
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

/**
 * `opened`: the surface the handoff opened. `openError`: why it couldn't open here, though the server handed off;
 * the person can still finish it in the app.
 */
export type CapabilityActResult = ActResponse & { opened?: OpenResult; openError?: string }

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
  /**
   * Ask the person for a delegation grant: some capabilities (ids or globs like `account.*`), for a while. Resolves
   * with the grant, or null if they refused. `act` and `query` ask by themselves when the server wants a grant.
   */
  connect(input: { name?: string; scopes: string[]; ttlMs?: number }): Promise<GrantView | null>
  /** Give the grant back. */
  disconnect(): Promise<void>
  /** UI SDK value changes on the page. */
  subscribe: UiAgent["subscribe"]
  /** Capability lifecycle events on the page. */
  onEvent(listener: (event: RouteEvent) => void): () => void
}

/** App-side runtime. Keep it out of the agent's reach: `call` can act as the user. */
export interface RouteRuntime {
  agent: RouteAgent
  readonly ui: UiAgent
  /** The manifest, fetched once. Unlike `agent.manifest()`, it isn't reported as an agent call. */
  manifest(): Promise<Manifest>
  /** The WebMCP registration, when `webmcp` is on and this runs in a browser. */
  readonly webmcp: WebMcpRegistration | undefined
  /**
   * Without `actor`, a call made while an agent's `act({ steps })` runs is the agent's, and any other the user's:
   * an app that forgets to pass the press's `source` fails safe, with a handoff rather than acting as the person.
   */
  call(
    kind: "action" | "query",
    capability: string,
    input: unknown,
    options?: { actor?: ActorKind | undefined; idempotencyKey?: string; signal?: AbortSignal },
  ): Promise<ActResponse>
  /**
   * Count calls with no actor as the agent's until the returned function is called, as during an agent's
   * `act({ steps })`. For agent tools that run app code for an agent, such as Nuxt's WebMCP tools.
   */
  agentScope(): () => void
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
  /** The person's delegation grants, for a "connected agents" settings section. */
  grants: {
    /** Active grants in every session of this user. */
    list(): Promise<GrantView[]>
    revoke(id: string): Promise<boolean>
    /**
     * Create a grant from the person's own settings page, such as a user-bound one (`binding: "user"`) to paste into
     * an MCP client. Returns the token, shown once: it isn't kept by the runtime, and never given to the in-page agent.
     */
    create(input: {
      name: string
      scopes: string[]
      ttlMs?: number
      binding?: GrantView["binding"]
    }): Promise<{ token: string; grant: GrantView }>
  }
}

export function createRouteRuntime(options: RouteRuntimeOptions = {}): RouteRuntime {
  const basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/$/, "")
  const manifestPath = options.manifestPath ?? MANIFEST_PATH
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
  // Handoff surfaces on the page, by capability, with what stops watching them.
  const shownHandoffs = new Map<string, { surface: string; stop: () => void }>()
  // The person's calls in flight, by capability: a surface closed meanwhile may be closing because it succeeded.
  const inflight = new Map<string, Promise<unknown>>()
  let manifestPromise: Promise<Manifest> | undefined
  const streamOptions = options.reconnectDelay ? { reconnectDelay: options.reconnectDelay } : {}
  const nameOf = (claimed: string | undefined): { name: string; claimed: boolean } => {
    if (typeof options.agentName === "function") return { name: options.agentName(claimed), claimed: false }
    if (claimed !== undefined) return { name: claimed, claimed: true }
    return { name: options.agentName ?? "Browser agent", claimed: false }
  }
  // Scopes the person refused, until when: an agent can't ask again and again until they give in.
  const refused = new Map<string, number>()
  const storage = grantStorage(basePath)
  let held: HeldGrant | undefined
  let heldLoaded = false
  const heldGrant = (): HeldGrant | undefined => {
    if (!heldLoaded) {
      heldLoaded = true
      held = storage.read()
    }
    return held
  }
  const setHeld = (next: HeldGrant | undefined) => {
    held = next
    heldLoaded = true
    storage.write(next)
  }
  // Another tab approved or dropped the grant.
  storage.onChange((next) => {
    held = next
    heldLoaded = true
  })
  // The expiries the server allows, learned from its last grant refusal.
  let ttl = { defaultTtlMs: 8 * 60 * 60 * 1000, maxTtlMs: 30 * 24 * 60 * 60 * 1000 }
  let connecting: Promise<GrantView | null> | undefined
  const agentHeaders = (): Record<string, string> => {
    const grant = heldGrant()
    return grant ? { [GRANT_HEADER]: grant.token } : {}
  }

  // Listeners are often the agent's code: one that throws must not fail the person's call.
  const emit = (event: RouteEvent): void => {
    for (const listener of listeners) {
      try {
        listener(event)
      } catch (error) {
        console.error("Route SDK: an event listener threw.", error)
      }
    }
  }

  /** The manifest entry of a capability, or undefined when it isn't listed or the manifest can't load. */
  async function entryOf(capability: string): Promise<Manifest["capabilities"][number] | undefined> {
    try {
      return (await manifest()).capabilities.find((c) => c.id === capability)
    } catch {
      return undefined
    }
  }

  /**
   * What the agent may see of the output of a person's call: what it could read in history. Fails closed: an
   * unlisted capability, or no manifest, shows nothing.
   */
  async function agentOutput(capability: string, output: unknown): Promise<unknown> {
    const policy = (await entryOf(capability))?.output
    if (!policy || policy.agent === "status" || policy.secret === true) return undefined
    let kept = output
    if (Array.isArray(policy.secret) && policy.secret.length) {
      if (typeof output !== "object" || output === null || Array.isArray(output)) return undefined
      const secret = policy.secret
      kept = Object.fromEntries(Object.entries(output).filter(([key]) => !secret.includes(key)))
    }
    return policy.agent === "summary" ? summarize(kept) : kept
  }

  // Off once the server answers that it has no grants, and so no tickets.
  let ticketsOff = false
  /** Whether the manifest says a person's call to this action needs a ticket, so it's taken up front. */
  async function expectsTicket(capability: string): Promise<boolean> {
    if (ticketsOff) return false
    const entry = await entryOf(capability)
    return entry?.kind === "action" && (entry.owner === "user" || entry.confirm === true)
  }

  async function readJson<T>(response: Response): Promise<T | undefined> {
    try {
      return (await response.json()) as T
    } catch {
      return undefined
    }
  }

  /** A one-time ticket for a person's call, from app code. Never offered to the agent. */
  async function takeTicket(capability: string): Promise<string | undefined> {
    try {
      const response = await fetchImpl(`${basePath}/tickets`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", [ACTOR_HEADER]: "user" },
        body: JSON.stringify({ capability }),
      })
      const body = await readJson<{ ticket?: string; error?: { code?: string } }>(response)
      if (response.status === 404 && body?.error?.code === "not_found") ticketsOff = true
      return body?.ticket
    } catch {
      return undefined
    }
  }

  /**
   * Whether to ask for a grant before an agent's call: the manifest says grants are on, and the grant held doesn't
   * cover this listed capability. Asking first saves a refused request, and its error in the console.
   */
  async function grantFirst(capability: string): Promise<boolean> {
    let known: Manifest
    try {
      known = await manifest()
    } catch {
      return false
    }
    if (!known.grants || !known.capabilities.some((c) => c.id === capability)) return false
    ttl = known.grants
    const grant = heldGrant()
    if (grant && Date.parse(grant.grant.expiresAt) <= Date.now()) setHeld(undefined)
    const current = heldGrant()
    return !current || !scopeMatches(current.grant.scopes, capability)
  }

  /** Ask the person for a grant that covers `capability`: up front, or after the server refused one. */
  async function grantFor(capability: string, refusal?: ActResponse): Promise<boolean> {
    if (refusal && refusal.status !== "error") return false
    const before = heldGrant()?.grant.scopes ?? []
    if (refusal?.status === "error") {
      if (refusal.error.grant) ttl = refusal.error.grant
      if (refusal.error.code === "grant_invalid") setHeld(undefined)
    }
    // Another call may already be asking: wait for it, and ask again only if it didn't cover this one.
    if (connecting) {
      const granted = await connecting.catch(() => null)
      if (granted && scopeMatches(granted.scopes, capability)) return true
    }
    try {
      const granted = await connect({ scopes: [...new Set([...before, capability])] })
      return granted !== null && scopeMatches(granted.scopes, capability)
    } catch {
      return false
    }
  }

  function connect(input: { name?: string; scopes: string[]; ttlMs?: number }): Promise<GrantView | null> {
    const run = async (): Promise<GrantView | null> => {
      let known: Manifest | undefined
      try {
        known = await manifest()
      } catch {
        // Ask anyway, without capability names.
      }
      const agent = nameOf(input.name)
      const heldScopes = heldGrant()?.grant.scopes ?? []
      const isHeld = (scope: string) => heldScopes.includes(scope)
      const now = Date.now()
      const scopes = [...new Set(input.scopes)].filter((scope) => isHeld(scope) || !((refused.get(scope) ?? 0) > now))
      const deny = (): null => {
        emit({ type: "grant.denied", scopes: [...input.scopes] })
        return null
      }
      // Nothing left to ask that the person hasn't just refused: refuse again without a dialog.
      if (scopes.every(isHeld)) return deny()

      const asked = input.ttlMs ? { ...ttl, defaultTtlMs: Math.min(input.ttlMs, ttl.maxTtlMs) } : ttl
      const prompt = options.connect ?? (typeof document === "undefined" ? undefined : defaultGrantPrompt)
      const decision = prompt ? await prompt(grantRequest(agent, scopes, known, asked)) : null
      for (const scope of scopes) {
        if (!isHeld(scope) && !decision?.scopes.includes(scope)) refused.set(scope, Date.now() + REFUSAL_COOLDOWN_MS)
      }
      if (!decision?.scopes.length) return deny()
      const { name } = agent

      const body = await mintGrant({ agent: { name }, scopes: decision.scopes, ttlMs: decision.ttlMs })
      setHeld(body)
      emit({ type: "grant.approved", grant: body.grant })
      return body.grant
    }
    const pending = run()
    connecting = pending
    void pending
      .finally(() => {
        if (connecting === pending) connecting = undefined
      })
      .catch(() => {})
    return pending
  }

  async function disconnect(): Promise<void> {
    const grant = heldGrant()
    if (!grant) return
    setHeld(undefined)
    await fetchImpl(`${basePath}/grants/${encodeURIComponent(grant.grant.id)}`, {
      method: "DELETE",
      credentials: "same-origin",
      headers: { [ACTOR_HEADER]: "agent", [GRANT_HEADER]: grant.token },
    }).catch(() => {})
  }

  async function mintGrant(body: object): Promise<HeldGrant> {
    const ticket = await takeTicket(GRANT_CAPABILITY)
    const response = await fetchImpl(`${basePath}/grants`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        [ACTOR_HEADER]: "user",
        ...(ticket ? { [TICKET_HEADER]: ticket } : {}),
      },
      body: JSON.stringify(body),
    })
    const read = await readJson<HeldGrant | { status: "error"; error: { message: string } }>(response)
    if (!response.ok || !read || !("token" in read)) {
      throw new Error(
        read && "error" in read ? read.error.message : `Could not approve the agent (HTTP ${response.status}).`,
      )
    }
    return read
  }

  const grants: RouteRuntime["grants"] = {
    async create({ name, scopes, ttlMs, binding }) {
      return mintGrant({ agent: { name }, scopes, ...(ttlMs ? { ttlMs } : {}), ...(binding ? { binding } : {}) })
    },
    async list() {
      const response = await fetchImpl(`${basePath}/grants`, {
        credentials: "same-origin",
        headers: { [ACTOR_HEADER]: "user" },
      })
      const body = await readJson<{ grants: GrantView[] }>(response)
      if (!response.ok || !body) throw new Error(`Could not list grants (HTTP ${response.status}).`)
      return body.grants
    },
    async revoke(id) {
      const response = await fetchImpl(`${basePath}/grants/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: { [ACTOR_HEADER]: "user" },
      })
      if (response.ok && heldGrant()?.grant.id === id) setHeld(undefined)
      return response.ok
    },
  }

  async function call(
    kind: "action" | "query",
    capability: string,
    input: unknown,
    callOptions: { actor?: ActorKind | undefined; idempotencyKey?: string; signal?: AbortSignal } = {},
  ): Promise<ActResponse> {
    const actor = callOptions.actor ?? inferActor(capability)
    const pending = callAs(actor, kind, capability, input, callOptions)
    if (actor !== "user" || kind !== "action") return pending
    // Known while in flight: a handoff surface that closes meanwhile may be closing because this succeeded.
    inflight.set(capability, pending)
    try {
      return await pending
    } finally {
      if (inflight.get(capability) === pending) inflight.delete(capability)
    }
  }

  async function callAs(
    actor: ActorKind,
    kind: "action" | "query",
    capability: string,
    input: unknown,
    { idempotencyKey, signal }: { idempotencyKey?: string; signal?: AbortSignal },
  ): Promise<ActResponse> {
    const workflowId = handoffWorkflows.get(capability)
    const send = async (headers: Record<string, string>): Promise<ActResponse> => {
      try {
        const response = await fetchImpl(`${basePath}/${kind === "action" ? "act" : "query"}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", [ACTOR_HEADER]: actor, ...headers },
          body: JSON.stringify({ capability, input, idempotencyKey, workflowId }),
          ...(signal ? { signal } : {}),
        })
        return (
          (await readJson<ActResponse>(response)) ?? {
            status: "error",
            error: { code: "bad_response", message: `Unexpected response (HTTP ${response.status}).` },
          }
        )
      } catch {
        return signal?.aborted
          ? { status: "error", error: { code: "aborted", message: "The call was cancelled." } }
          : { status: "error", error: { code: "network_error", message: "The request did not reach the server." } }
      }
    }

    // A person's call an agent couldn't make needs a ticket: taken up front when the manifest says so, else on the
    // server's `ticket_required` (a shared action whose permission refuses agents), once.
    const early = actor === "user" && (await expectsTicket(capability)) ? await takeTicket(capability) : undefined
    let body =
      actor === "agent" && (await grantFirst(capability)) && !(await grantFor(capability))
        ? GRANT_DENIED
        : await send(actor === "agent" ? agentHeaders() : early ? { [TICKET_HEADER]: early } : {})
    if (actor === "user" && errorCode(body) === "ticket_required") {
      const ticket = await takeTicket(capability)
      if (ticket) body = await send({ [TICKET_HEADER]: ticket })
    } else if (actor === "agent" && GRANT_CODES.has(errorCode(body) ?? "")) {
      body = (await grantFor(capability, body)) ? await send(agentHeaders()) : GRANT_DENIED
    }

    // The workflow's stream reports this call, to every tab, with the agent's view of it.
    const streamed = workflowId !== undefined && connected.has(workflowId)
    if (kind === "action") {
      if (body.status === "ok") {
        if (!streamed) {
          const output = actor === "user" ? await agentOutput(capability, body.output) : body.output
          emit({ type: "action.completed", capability, actor, output })
        }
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
      if (body.status === "ok" && actor === "user") {
        handoffWorkflows.delete(capability)
        settleHandoff(capability)
      }
    }
    return body
  }

  /** The person finished a handoff: its surface may close, and its draft is spent. */
  function settleHandoff(capability: string): void {
    shownHandoffs.get(capability)?.stop()
    shownHandoffs.delete(capability)
    drafts.delete(capability)
  }

  /** Report a handoff surface that leaves the page before the person's call succeeds. */
  function watchHandoff(capability: string, surface: string, workflowId?: string): void {
    if (typeof MutationObserver === "undefined") return
    shownHandoffs.get(capability)?.stop()
    const selector = surfaceSelector(surface)
    const observer = new MutationObserver(() => {
      if (document.querySelector(selector)) return
      observer.disconnect()
      void (inflight.get(capability) ?? Promise.resolve()).then(() => {
        if (shownHandoffs.get(capability) !== entry) return
        shownHandoffs.delete(capability)
        drafts.delete(capability)
        emit({ type: "handoff.dismissed", capability, surface, ...(workflowId ? { workflowId } : {}) })
      })
    })
    const entry = { surface, stop: () => observer.disconnect() }
    shownHandoffs.set(capability, entry)
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-surface"],
    })
  }

  /** Tell the agent a handoff's surface is open, and watch it. */
  function handoffOpened(capability: string, surface: string, workflowId?: string): void {
    emit({ type: "handoff.opened", capability, surface })
    watchHandoff(capability, surface, workflowId)
  }

  function live(capability: string, input: unknown, { actor }: { actor: ActorKind }): LiveQuery {
    // The input goes in the body, never the URL, which proxies and access logs keep.
    const body = JSON.stringify({ input: input ?? {} })
    return openLiveQuery(
      (signal) =>
        fetchImpl(`${basePath}/live/${encodeURIComponent(capability)}`, {
          method: "POST",
          credentials: "same-origin",
          headers: {
            accept: "text/event-stream",
            "content-type": "application/json",
            [ACTOR_HEADER]: actor,
            ...(actor === "agent" ? agentHeaders() : {}),
          },
          body,
          signal,
        }),
      streamOptions,
    )
  }

  const workflowStream = (workflowId: string) => (signal: AbortSignal, after: number) =>
    fetchImpl(`${basePath}/workflows/${encodeURIComponent(workflowId)}/events${after ? `?after=${after}` : ""}`, {
      credentials: "same-origin",
      headers: { accept: "text/event-stream", [ACTOR_HEADER]: "agent", ...agentHeaders() },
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
            .then((opened) => handoffOpened(capability, opened.surface.id, workflowId))
            .catch(() => {})
        }
        return
      }
      case "handoff.completed":
        if (handoffWorkflows.get(capability) === workflowId) {
          handoffWorkflows.delete(capability)
          settleHandoff(capability)
        }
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
    const pending = openWorkflow(workflowId, workflowStream(workflowId), {
      ...streamOptions,
      onEvent: (event, isLive) => {
        onWorkflowEvent(workflowId, event, isLive)
        // Nothing more will happen: stop following.
        if (isLive && handle && (handle.state.status === "completed" || handle.state.status === "failed")) {
          handle.close()
        }
      },
      // Ended for good, finished or refused: the page reports this workflow's calls itself again.
      onEnd: () => {
        followed.delete(workflowId)
        connected.delete(workflowId)
      },
    })
      .then((opened) => {
        handle = opened
        if (!opened.closed) connected.add(workflowId)
        return opened
      })
      .catch(() => {
        followed.delete(workflowId)
        return undefined
      })
    followed.set(workflowId, pending)
  }

  function manifest(): Promise<Manifest> {
    manifestPromise ??= fetchImpl(manifestPath, { credentials: "same-origin" }).then(async (response) => {
      const body = await readJson<Manifest>(response)
      if (!response.ok || !body) {
        manifestPromise = undefined
        throw new Error(`Could not load ${manifestPath} (HTTP ${response.status}).`)
      }
      return body
    })
    return manifestPromise
  }

  async function discover(query?: string): Promise<DiscoverEntry[]> {
    const url = query ? `${basePath}/capabilities?q=${encodeURIComponent(query)}` : `${basePath}/capabilities`
    const response = await fetchImpl(url, {
      credentials: "same-origin",
      headers: { [ACTOR_HEADER]: "agent", ...agentHeaders() },
    })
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

  /** The surface `open` would use, or why none can open here. */
  function openable(capabilityId: string, candidates: Surface[] | undefined): Surface | Error {
    if (!candidates?.length) return new Error(`Capability "${capabilityId}" has no surface to open.`)
    const withOpener = candidates.find((s) => s.kind !== "page" && surfaces.get(s.id)?.[s.kind])
    return (
      withOpener ??
      candidates.find((s) => s.href) ??
      new Error(`No surface of "${capabilityId}" can be opened here: register an opener or give it an href.`)
    )
  }

  async function open(capabilityId: string, known?: Surface[]): Promise<OpenResult> {
    const candidates = known ?? (await manifest()).capabilities.find((c) => c.id === capabilityId)?.surfaces
    const surface = openable(capabilityId, candidates)
    if (surface instanceof Error) throw surface
    const withOpener = surface.kind !== "page" && surfaces.get(surface.id)?.[surface.kind] ? surface : undefined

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
      // Say now if it can't open: the caller won't hear about it later.
      const surface = openable(handedOff, result.surfaces)
      if (surface instanceof Error) return { ...result, openError: surface.message }
      setTimeout(() => {
        open(handedOff, result.surfaces)
          .then((opened) => handoffOpened(handedOff, opened.surface.id, result.workflowId))
          .catch(() => {})
      }, 0)
      return result
    }

    // The server handed off either way: a surface that can't open here doesn't make the call fail.
    try {
      const opened = await open(handedOff, result.surfaces)
      handoffOpened(handedOff, opened.surface.id, result.workflowId)
      return { ...result, opened }
    } catch (error) {
      return { ...result, openError: error instanceof Error ? error.message : String(error) }
    }
  }

  async function storeDraft(capability: string, input: unknown): Promise<void> {
    if (typeof input !== "object" || input === null || Array.isArray(input)) return
    let secret: Set<string>
    try {
      const entry = (await manifest()).capabilities.find((c) => c.id === capability)
      // Not in the public manifest (`listed: false`): we can't tell which fields are secret, so keep nothing.
      if (!entry) return
      secret = new Set(entry.secretFields)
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

  /** How many agent `act({ steps })` calls are running. A call with no actor during one is the agent's. */
  let agentSteps = 0
  /** How many agent scopes are open: an agent tool's own code runs, so a call with no actor is the agent's. */
  let agentScopes = 0

  function agentScope(): () => void {
    agentScopes++
    let released = false
    return () => {
      if (!released) {
        released = true
        agentScopes--
      }
    }
  }
  const warnedInferred = new Set<string>()

  function inferActor(capability: string): ActorKind {
    if (agentSteps === 0) return agentScopes > 0 ? "agent" : "user"
    // A press the agent's steps made: the app's handler should have passed the press's source.
    if (!warnedInferred.has(capability)) {
      warnedInferred.add(capability)
      console.warn(
        `Route SDK: "${capability}" was called without a source while an agent's steps ran, so it runs as the agent. ` +
          "Pass the press's source (run(input, { source })) so a person's press made meanwhile isn't handed off.",
      )
    }
    return "agent"
  }

  async function actOnSteps(input: { steps: AgentStep[] }): Promise<StepsActResult> {
    const events: RouteEvent[] = []
    const stop = onEvent((event) => {
      if (event.type !== "agent.called") events.push(event)
    })
    agentSteps++
    try {
      const result = await ui().act(input)
      const ignored = result.steps
        .filter((done) => wasIgnored(input.steps[done.step], done, result.values))
        .map((done) => ({ step: done.step, ref: done.ref }))
      return { ...result, ignored, events }
    } finally {
      agentSteps--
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
          return openWorkflow(workflowId, workflowStream(workflowId), streamOptions)
        },
        (handle) => handle.state.status,
      ),
    connect: (input) =>
      traced(
        "connect",
        input.scopes.join(", "),
        () => connect(input),
        (grant) => (grant ? "approved" : "denied"),
      ),
    disconnect: () => traced("disconnect", undefined, disconnect, () => "ok"),
    subscribe: (listener) => ui().subscribe(listener),
    onEvent,
  }

  if (options.exposeOnWindow && typeof window !== "undefined") {
    Object.defineProperty(window, "routeSdk", { value: agent, configurable: true })
  }

  // Join the other tabs now: a tab that never calls anything must still hear which workflows to follow.
  if (typeof window !== "undefined") tabsOf()

  /**
   * A handoff link from outside the page, such as an MCP agent's, names the workflow (review 9.1): read it as the
   * person, and tie its waiting handoffs to it, so their call continues it. The parameter is removed, so a reload or
   * a shared URL doesn't pick it up again. A workflow that isn't this person's is refused by the server, and ignored.
   */
  async function pickUpLinkedHandoff(): Promise<void> {
    const url = new URL(window.location.href)
    const workflowId = url.searchParams.get(WORKFLOW_PARAM)
    if (!workflowId) return
    url.searchParams.delete(WORKFLOW_PARAM)
    window.history.replaceState(window.history.state, "", url.href)

    const stream = (signal: AbortSignal, after: number) =>
      fetchImpl(`${basePath}/workflows/${encodeURIComponent(workflowId)}/events${after ? `?after=${after}` : ""}`, {
        credentials: "same-origin",
        headers: { accept: "text/event-stream", [ACTOR_HEADER]: "user" },
        signal,
      })
    let waiting: WorkflowHandle["state"]["waitingOn"]
    try {
      const handle = await openWorkflow(workflowId, stream, streamOptions)
      waiting = handle.state.waitingOn
      handle.close()
    } catch {
      return
    }
    for (const { capability, reason } of waiting) {
      handoffWorkflows.set(capability, workflowId)
      emit({ type: "handoff.requested", capability, reason, workflowId })
    }
    const [first] = waiting
    if (!first) return
    // After the page has mounted, so a modal's opener is registered.
    if (document.readyState !== "complete") {
      await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }))
    }
    await nextFrame()
    open(first.capability)
      .then((opened) => handoffOpened(first.capability, opened.surface.id, workflowId))
      .catch(() => {})
  }
  if (typeof window !== "undefined") void pickUpLinkedHandoff().catch(() => {})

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
    manifest,
    call,
    agentScope,
    live,
    grants,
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
