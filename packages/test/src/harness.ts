import {
  isProduction,
  ACTOR_HEADER,
  createWorkflowFold,
  DEFAULT_BASE_PATH,
  GRANT_CAPABILITY,
  GRANT_HEADER,
  readProjected,
  TICKET_HEADER,
  type ActorKind,
  type ActResponse,
  type Audience,
  type Capability,
  type DiscoverEntry,
  type ExecutionStore,
  type GrantStore,
  type GrantView,
  type Principal,
  type ProjectedEvent,
  type ProjectedReadOptions,
  type WorkflowState,
} from "@route-sdk/core"
import {
  createRouteHandler,
  WORKFLOW_HEADER,
  type GrantOptions,
  type ResolvedContext,
  type RouteHandler,
  type RouteHandlerOptions,
} from "@route-sdk/server"
import { createMemoryGrantStore, createMemoryStore } from "@route-sdk/store-memory"

const ORIGIN = "http://route.test"

/** What the agent asks the simulated person to approve. */
export interface TestGrantRequest {
  agent: { name: string }
  scopes: string[]
}

/** The simulated person's answer: what they approve, or null to refuse. */
export type TestGrantAnswer = { scopes: string[]; ttlMs?: number } | null

export interface RouteHarnessOptions<Context = unknown> {
  capabilities: readonly Capability[]
  /** The signed-in person. Defaults to `{ authenticated: true, userId: "test-user", sessionId: "test-session" }`. */
  principal?: Partial<Omit<Principal, "actor">>
  /** The app's context, made once per harness, so each test starts from fresh data. */
  ctx?: () => Context
  /** Resolve the principal and context from the request yourself. Replaces `principal` and `ctx`. */
  context?: RouteHandlerOptions<Context>["context"]
  /**
   * Where history is recorded. Defaults to a fresh `store-memory` store. `simulateUser` refuses a store that isn't
   * marked `simulation: true`.
   */
  store?: ExecutionStore
  /** Turn delegation grants on. `true` uses a fresh in-memory grant store. */
  grants?: boolean | (Omit<GrantOptions, "store"> & { store?: GrantStore })
  /**
   * How the simulated person answers the agent's grant requests. Defaults to approving every scope asked for.
   * Approving goes through `simulateUser`, so it needs a simulation store.
   */
  connect?: (request: TestGrantRequest) => TestGrantAnswer | Promise<TestGrantAnswer>
  /** The agent's name on its grants. Defaults to `"Test agent"`. */
  agentName?: string
  /** Called with unexpected handler errors. By default they are thrown at the end of the call that hit them. */
  onError?: RouteHandlerOptions<Context>["onError"]
}

/** An `/act` or `/query` response, with the workflow that recorded it. */
export type TestResponse = ActResponse & { workflowId?: string }

export interface CallInput {
  capability: string
  input?: unknown
  workflowId?: string
  idempotencyKey?: string
}

export interface TestAgent {
  discover(query?: string): Promise<DiscoverEntry[]>
  act(call: CallInput): Promise<TestResponse>
  query(call: Omit<CallInput, "workflowId" | "idempotencyKey">): Promise<TestResponse>
  /**
   * The workflow as the agent may see it, read through the server's workflow stream up to its `ready`: the
   * workflow must be the person's, and a grant must cover it. A refusal rejects with a `RouteTestError`.
   */
  resume(input: { workflowId: string }): Promise<WorkflowState & { events: ProjectedEvent[] }>
  /** Ask the simulated person for a grant now, instead of on the first refused call. */
  connect(input: { scopes: string[]; ttlMs?: number }): Promise<GrantView | null>
  /** Forget the grant this agent holds. It stays valid on the server until revoked or expired. */
  disconnect(): void
  /** The grant this agent holds, if any. */
  readonly grant: GrantView | undefined
}

export interface TestUser {
  act(call: CallInput): Promise<TestResponse>
  query(call: Omit<CallInput, "workflowId" | "idempotencyKey">): Promise<TestResponse>
  /**
   * Finish the handoff open in a workflow with the person's own call. Pass `capability` when more than one is open.
   * Secret fields go to the handler and never to the store.
   */
  complete(workflowId: string, input: unknown, options?: { capability?: string }): Promise<TestResponse>
  /** Approve a grant for an agent. Returns its token. */
  approve(request: { agent?: { name: string }; scopes: string[]; ttlMs?: number }): Promise<{
    token: string
    grant: GrantView
  }>
  grants(): Promise<GrantView[]>
  revoke(id: string): Promise<boolean>
}

/** The store as each audience reads it. */
export interface TestStore {
  /** Every event of a workflow, projected for `audience` (`"agent"` by default). */
  read(workflowId: string, audience?: Audience | ProjectedReadOptions): Promise<ProjectedEvent[]>
  /** The store itself. */
  readonly store: ExecutionStore
}

export interface RouteHarness {
  readonly handler: RouteHandler
  readonly agent: TestAgent
  readonly store: TestStore
  /** Send a raw request to the handler, as a same-origin browser would. */
  request(
    path: string,
    init?: { method?: string; actor?: ActorKind; headers?: HeadersInit; body?: unknown },
  ): Promise<Response>
}

/** A refusal from the server, where the harness has no response to return it in: `code` is `error.code`. */
export class RouteTestError extends Error {
  readonly code: string
  readonly status: number
  constructor(status: number, code: string, message: string) {
    super(`${code}: ${message}`)
    this.name = "RouteTestError"
    this.code = code
    this.status = status
  }
}

/** The events of a workflow stream up to `ready`, then the stream is cancelled. */
async function readUntilReady(response: Response, workflowId: string): Promise<ProjectedEvent[]> {
  const reader = (response.body ?? new ReadableStream<Uint8Array>()).getReader()
  const decoder = new TextDecoder()
  const events: ProjectedEvent[] = []
  let buffer = ""
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new Error(`The stream of workflow "${workflowId}" ended before it was ready.`)
      buffer += decoder.decode(value, { stream: true }).replaceAll("\r\n", "\n")
      let end: number
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        let type = "message"
        const data: string[] = []
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) type = line.slice(6).trim()
          else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""))
        }
        if (type === "ready") return events
        if (type === "event") events.push(JSON.parse(data.join("\n")) as ProjectedEvent)
        if (type === "error") {
          const body = JSON.parse(data.join("\n")) as ActResponse
          const error = body.status === "error" ? body.error : { code: "stream_error", message: data.join("\n") }
          throw new RouteTestError(200, error.code, error.message)
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

/** What `simulateUser` guards: each harness's store and person. */
const simulated = new WeakMap<RouteHarness, { store: ExecutionStore; user: TestUser }>()

/**
 * The person, simulated, for a test to act as. Throws unless the harness's store is marked `simulation: true`
 * (`store-memory` is) and `NODE_ENV` isn't `"production"`: a test must never act as a real person over real history.
 */
export function simulateUser(harness: RouteHarness): TestUser {
  const entry = simulated.get(harness)
  if (!entry) throw new TypeError("simulateUser takes a harness from createRouteHarness or the test fixtures.")
  if (isProduction()) throw new Error('simulateUser refuses to run with NODE_ENV "production".')
  if (entry.store.simulation !== true) {
    throw new Error(
      "simulateUser needs a store marked simulation: true, such as store-memory. This store may hold real people's history.",
    )
  }
  return entry.user
}

const json = async (response: Response): Promise<TestResponse> => {
  const body = (await response.json()) as TestResponse
  const workflowId = response.headers.get(WORKFLOW_HEADER)
  return workflowId && !body.workflowId ? { ...body, workflowId } : body
}

const codeOf = (response: TestResponse): string | undefined =>
  response.status === "error" ? response.error.code : undefined

/** Read every projected event of a workflow. */
export async function readAll(
  store: ExecutionStore,
  workflowId: string,
  audience: Audience | ProjectedReadOptions = "agent",
): Promise<ProjectedEvent[]> {
  const options = typeof audience === "string" ? { audience } : audience
  const events: ProjectedEvent[] = []
  for await (const event of readProjected(store, workflowId, options)) events.push(event)
  return events
}

/**
 * The app's route handler, in process, with an agent and a store to test it through. Every call goes through the real
 * handler: origin and actor checks, permissions, ownership, grants and tickets all apply.
 *
 * `createRouteTest` makes one per test. Use this directly with another test runner.
 */
export function createRouteHarness<Context = unknown>(options: RouteHarnessOptions<Context>): RouteHarness {
  const store = options.store ?? createMemoryStore()
  const principal: Omit<Principal, "actor"> = {
    authenticated: true,
    userId: "test-user",
    sessionId: "test-session",
    ...options.principal,
  }
  const ctx = options.ctx?.() as Context
  const context = options.context ?? ((): ResolvedContext<Context> => ({ principal, ctx }))
  const grantOptions: GrantOptions | undefined = options.grants
    ? (() => {
        const { store: grantStore, ...rest } = options.grants === true ? {} : options.grants
        return { ...rest, store: grantStore ?? createMemoryGrantStore() }
      })()
    : undefined

  const errors: unknown[] = []
  const handler = createRouteHandler<Context>({
    capabilities: options.capabilities,
    context,
    store,
    onError: options.onError ?? ((error) => void errors.push(error)),
    ...(grantOptions ? { grants: grantOptions } : {}),
  })

  async function request(
    path: string,
    init: { method?: string; actor?: ActorKind; headers?: HeadersInit; body?: unknown } = {},
  ): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set("origin", ORIGIN)
    if (init.actor) headers.set(ACTOR_HEADER, init.actor)
    if (init.body !== undefined) headers.set("content-type", "application/json")
    const built = new Request(`${ORIGIN}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
    // DOM test environments (happy-dom, jsdom) drop Origin, a header only browsers may set: put back what they send.
    if (built.headers.get("origin") !== ORIGIN) Object.defineProperty(built, "headers", { value: headers })
    const response = await handler(built)
    const thrown = errors.shift()
    if (thrown !== undefined) throw thrown
    if (!response) throw new Error(`The route handler doesn't serve ${path}.`)
    return response
  }

  const base = DEFAULT_BASE_PATH

  // The person: their calls take a ticket when the server asks for one, as the client does.
  async function userCall(kind: "act" | "query", call: CallInput): Promise<TestResponse> {
    const body = { ...call, input: call.input ?? {} }
    const first = await json(await request(`${base}/${kind}`, { actor: "user", body }))
    if (codeOf(first) !== "ticket_required") return first
    const ticket = await takeTicket(call.capability)
    return json(await request(`${base}/${kind}`, { actor: "user", body, headers: { [TICKET_HEADER]: ticket } }))
  }

  async function takeTicket(capability: string): Promise<string> {
    const response = await request(`${base}/tickets`, { actor: "user", body: { capability } })
    const body = (await response.json()) as { ticket?: string } & TestResponse
    if (!body.ticket) throw new Error(`No ticket for "${capability}": ${JSON.stringify(body)}`)
    return body.ticket
  }

  const user: TestUser = {
    act: (call) => userCall("act", call),
    query: (call) => userCall("query", call),
    async complete(workflowId, input, completeOptions = {}) {
      const state = createWorkflowFold(workflowId)
      for (const event of await readAll(store, workflowId, "system")) state.apply(event)
      const open = state.state.waitingOn
      const capability = completeOptions.capability ?? (open.length === 1 ? open[0]?.capability : undefined)
      if (!capability) {
        throw new Error(
          open.length
            ? `Workflow "${workflowId}" waits on ${open.map((o) => o.capability).join(", ")}: pass { capability }.`
            : `Workflow "${workflowId}" has no open handoff.`,
        )
      }
      return userCall("act", { capability, input, workflowId })
    },
    async approve({ agent = { name: options.agentName ?? "Test agent" }, scopes, ttlMs }) {
      const response = await request(`${base}/grants`, {
        actor: "user",
        headers: { [TICKET_HEADER]: await takeTicket(GRANT_CAPABILITY) },
        body: { agent, scopes, ...(ttlMs === undefined ? {} : { ttlMs }) },
      })
      const body = (await response.json()) as { token?: string; grant?: GrantView } & TestResponse
      if (!body.token || !body.grant) throw new Error(`The grant was refused: ${JSON.stringify(body)}`)
      return { token: body.token, grant: body.grant }
    },
    async grants() {
      const body = (await (await request(`${base}/grants`, { actor: "user" })).json()) as { grants?: GrantView[] }
      return body.grants ?? []
    },
    async revoke(id) {
      const response = await request(`${base}/grants/${encodeURIComponent(id)}`, { method: "DELETE", actor: "user" })
      if (response.ok) {
        if (held?.grant.id === id) held = undefined
        return true
      }
      return false
    },
  }

  const harness = {} as RouteHarness
  // Approving a grant is the person's act: it goes through the same guard as the `user` fixture.
  const approver = (): TestUser => simulateUser(harness)

  let held: { token: string; grant: GrantView } | undefined
  const connect = options.connect ?? ((asked: TestGrantRequest): TestGrantAnswer => ({ scopes: asked.scopes }))

  async function connectAgent(scopes: string[], ttlMs?: number): Promise<GrantView | null> {
    const name = options.agentName ?? "Test agent"
    const answer = await connect({ agent: { name }, scopes })
    if (!answer || !answer.scopes.length) return null
    const ttl = answer.ttlMs ?? ttlMs
    held = await approver().approve({
      agent: { name },
      scopes: answer.scopes,
      ...(ttl === undefined ? {} : { ttlMs: ttl }),
    })
    return held.grant
  }

  // The agent: on a grant refusal it asks the person once, then retries, as the client does.
  async function agentCall(path: string, body: object, capability: string): Promise<TestResponse> {
    const send = async () =>
      json(
        await request(path, {
          actor: "agent",
          body,
          ...(held ? { headers: { [GRANT_HEADER]: held.token } } : {}),
        }),
      )
    const first = await send()
    const code = codeOf(first)
    if (code !== "grant_required" && code !== "grant_invalid" && code !== "grant_scope") return first
    const scopes = code === "grant_scope" && held ? [...new Set([...held.grant.scopes, capability])] : [capability]
    if (code === "grant_invalid") held = undefined
    if (!(await connectAgent(scopes))) {
      return { status: "error", error: { code: "grant_denied", message: "The person refused the grant." } }
    }
    return send()
  }

  const agent: TestAgent = {
    async discover(query) {
      const search = query ? `?q=${encodeURIComponent(query)}` : ""
      const response = await request(`${base}/capabilities${search}`, {
        actor: "agent",
        ...(held ? { headers: { [GRANT_HEADER]: held.token } } : {}),
      })
      return ((await response.json()) as { capabilities: DiscoverEntry[] }).capabilities
    },
    act: (call) => agentCall(`${base}/act`, { ...call, input: call.input ?? {} }, call.capability),
    query: (call) => agentCall(`${base}/query`, { ...call, input: call.input ?? {} }, call.capability),
    async resume({ workflowId }) {
      const response = await request(`${base}/workflows/${encodeURIComponent(workflowId)}/events?after=0`, {
        actor: "agent",
        headers: { accept: "text/event-stream", ...(held ? { [GRANT_HEADER]: held.token } : {}) },
      })
      if (!response.headers.get("content-type")?.includes("text/event-stream")) {
        const body = (await response.json().catch(() => ({}))) as { error?: { code: string; message: string } }
        const error = body.error ?? { code: "bad_response", message: `HTTP ${response.status}` }
        throw new RouteTestError(response.status, error.code, error.message)
      }
      const events = await readUntilReady(response, workflowId)
      const fold = createWorkflowFold(workflowId)
      for (const event of events) fold.apply(event)
      return { ...fold.state, events }
    },
    connect: ({ scopes, ttlMs }) => connectAgent(scopes, ttlMs),
    disconnect() {
      held = undefined
    },
    get grant() {
      return held?.grant
    },
  }

  Object.assign(harness, {
    handler,
    agent,
    store: {
      read: (workflowId: string, audience?: Audience | ProjectedReadOptions) => readAll(store, workflowId, audience),
      store,
    },
    request,
  })
  simulated.set(harness, { store, user })
  return harness
}
