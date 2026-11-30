import {
  ACTOR_HEADER,
  assertStoreContract,
  readProjected,
  subscribeProjected,
  authorize,
  buildManifest,
  createEvent,
  hasSecretOutput,
  isProduction,
  isWorkflow,
  withoutSecretOutput,
  DEFAULT_BASE_PATH,
  MANIFEST_PATH,
  RouteError,
  toManifestEntry,
  type ActorKind,
  type ActResponse,
  type Capability,
  type DiscoverEntry,
  type ExecutionStore,
  type Issue,
  type Manifest,
  type Principal,
  type ProjectedEvent,
  type StandardSchemaV1,
  scopeMatches,
} from "@route-sdk/core"

import { createMemoryEventBus, type EventBus } from "./events.ts"
import { createGrantGate, type GrantGate, type GrantOptions, type Refusal } from "./grants.ts"
import { sseStream } from "./sse.ts"
import { actorOf, createWorkflowEngine, StoreError } from "./workflows.ts"

/** Response header naming the workflow an action's events were recorded under, when a store is set. */
export const WORKFLOW_HEADER = "route-workflow"

export { ACTOR_HEADER, DEFAULT_BASE_PATH, MANIFEST_PATH }
export type { ActResponse, DiscoverEntry }
export { createMemoryEventBus, type EventBus, type ServerEvent } from "./events.ts"
export { sseStream, type SseOptions, type SseSink } from "./sse.ts"
export type { GrantOptions } from "./grants.ts"
export { foldWorkflow, type EngineState, type OpenHandoff, type StepRecord } from "./workflows.ts"

export interface ResolvedContext<Context = unknown> {
  principal: Omit<Principal, "actor">
  ctx: Context
}

export interface RouteHandlerOptions<Context = unknown> {
  capabilities: readonly Capability[]
  /** Path prefix for session-aware endpoints. Defaults to `/_route`. */
  basePath?: string
  /**
   * Where the manifest is served. Defaults to `/.well-known/agent-capabilities.json`. An app mounted under a path
   * prefix (Nuxt's `app.baseURL`) doesn't own the origin's root: it serves the manifest under its prefix, and pages
   * point agents to it with `<link rel="agent-capabilities">`.
   */
  manifestPath?: string
  /** Resolve the signed-in principal from the request (session cookie, etc.). Defaults to anonymous. */
  context?: (request: Request) => ResolvedContext<Context> | Promise<ResolvedContext<Context>>
  /** Extra origins accepted on mutating requests, e.g. behind a proxy. The request's own origin is always accepted. */
  allowedOrigins?: readonly string[]
  /** Idempotency-key replay window. `false` disables it. */
  idempotency?: false | { ttlMs?: number; maxEntries?: number }
  /** Called with unexpected handler errors. The caller only sees `internal_error`. */
  onError?: (error: unknown, capability: Capability) => void
  /** Carries `action.completed` to live queries. Defaults to an in-process bus. */
  events?: EventBus
  /** Heartbeat interval of live streams. Defaults to 15 s. */
  liveHeartbeatMs?: number
  /**
   * Records each action call as events: `action.requested`, then `action.completed` or `action.failed`.
   * Secret input fields are removed before the store sees them.
   */
  store?: ExecutionStore
  /**
   * Delegation grants (docs/design/008). With them, an agent call needs a grant the person approved, and a person's
   * call that an agent couldn't make needs a one-time ticket. `context` must return `principal.sessionId`.
   *
   * Without them, `Route-Actor` is whatever the caller says, so an in-page agent can claim to be the person and skip
   * a handoff. With `NODE_ENV=production` the handler refuses to start without grants while any action needs the
   * person (user-owned or `confirm`). Pass `false` to run without them anyway.
   */
  grants?: GrantOptions | false
}

export type RouteHandler = ((request: Request) => Promise<Response | undefined>) & {
  /** Whether this handler owns `pathname`; lets hosts skip building a `Request` otherwise. */
  matches(pathname: string): boolean
  /**
   * Revoke every active grant of the user, in every session and binding, such as after a password change or a
   * suspected takeover. Live queries and workflow streams under them end at once. Returns the revoked ids. Throws
   * when the handler has no `grants`.
   */
  revokeGrants(userId: string): Promise<string[]>
}

const json = (body: unknown, status = 200, headers?: HeadersInit): Response => {
  // `HeadersInit` may be a tuple array or a `Headers` instance, which object spread would mangle.
  const merged = new Headers(headers)
  if (!merged.has("cache-control")) merged.set("cache-control", "no-store")
  return Response.json(body, { status, headers: merged })
}

const isRefusal = (value: unknown): value is Refusal => Array.isArray(value)

const internalError: ActResponse = {
  status: "error",
  error: { code: "internal_error", message: "Could not check access." },
}
const storeLost: ActResponse = {
  status: "error",
  error: { code: "store_unavailable", message: "The history stopped updating. Reconnect to follow it again." },
}
const grantRevoked: ActResponse = {
  status: "error",
  error: { code: "grant_invalid", message: "This grant is unknown, expired or revoked." },
}

const fail = (status: number, code: string, message: string, extra?: object): Response =>
  json({ status: "error", error: { code, message, ...extra } } satisfies ActResponse, status)

class IdempotencyCache {
  private entries = new Map<string, { capability: string; expires: number; response: Promise<[number, ActResponse]> }>()

  constructor(
    private ttlMs: number,
    private maxEntries: number,
  ) {}

  run(
    key: string,
    capability: Capability,
    fn: () => Promise<[number, ActResponse]>,
  ): Promise<[number, ActResponse]> | "conflict" {
    const now = Date.now()
    const hit = this.entries.get(key)
    if (hit && hit.expires > now) return hit.capability === capability.id ? hit.response : "conflict"

    const response = fn()
    // Kept for replays without its secret output: the first reply has it, a replay never does.
    const kept = hasSecretOutput(capability)
      ? response.then(([status, body]): [number, ActResponse] =>
          body.status === "ok"
            ? [status, { ...body, output: withoutSecretOutput(capability, body.output) ?? null }]
            : [status, body],
        )
      : response
    this.entries.set(key, { capability: capability.id, expires: now + this.ttlMs, response: kept })
    // Never cache server errors, so the caller can retry with the same key.
    void response.then(
      ([status]) => {
        if (status >= 500) this.entries.delete(key)
      },
      () => this.entries.delete(key),
    )
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    return response
  }
}

function normalizeIssues(issues: readonly StandardSchemaV1.Issue[]): Issue[] {
  // Messages and paths only: never echo the submitted values, which may be secret.
  return issues.map((issue) => {
    const path = issue.path?.map((segment) => {
      const key = typeof segment === "object" ? segment.key : segment
      return typeof key === "symbol" ? String(key) : key
    })
    return path?.length ? { message: issue.message, path } : { message: issue.message }
  })
}

/**
 * Fetch-standard handler. Returns `undefined` for requests it does not own,
 * so hosts (Nitro, Hono, Next route handlers) can fall through.
 *
 * - GET  /.well-known/agent-capabilities.json   public manifest
 * - GET  {base}/capabilities?q=                 session-aware discovery
 * - POST {base}/act                             run an action
 * - POST {base}/query                           run a query
 * - POST {base}/live/{capability}                stream a live query (SSE); QUERY too
 * - GET  {base}/workflows/{id}/events?after=     stream a workflow's events (SSE, needs a store)
 * - POST {base}/tickets                          a one-time ticket for a person's call (needs grants)
 * - GET  {base}/grants, POST {base}/grants       list or approve delegation grants (needs grants)
 * - DELETE {base}/grants/{id}                    revoke a grant (needs grants)
 */
const listIds = (capabilities: readonly Capability[]): string => {
  const named = capabilities
    .slice(0, 3)
    .map((c) => `"${c.id}"`)
    .join(", ")
  return capabilities.length > 3 ? `${named} and ${capabilities.length - 3} more` : named
}

export function createRouteHandler<Context = unknown>(options: RouteHandlerOptions<Context>): RouteHandler {
  const basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/$/, "")
  const manifestPath = options.manifestPath ?? MANIFEST_PATH
  // Drafts from `route-sdk discover` are left out until someone deletes `draft: true` (docs/design/010).
  const drafts = options.capabilities.filter((capability) => capability.draft)
  if (drafts.length) {
    console.warn(
      `Route SDK: skipping ${drafts.length} draft capabilit${drafts.length === 1 ? "y" : "ies"} until reviewed: ${drafts.map((c) => c.id).join(", ")}.`,
    )
  }
  const capabilities = options.capabilities.filter((capability) => !capability.draft)
  const manifest: Manifest = buildManifest(capabilities)
  const manifestBody = JSON.stringify(manifest)
  const byId = new Map<string, Capability>()
  for (const capability of capabilities) {
    const current = byId.get(capability.id)
    if (!current || capability.version > current.version) byId.set(capability.id, capability)
  }
  const idempotency =
    options.idempotency === false
      ? undefined
      : new IdempotencyCache(
          options.idempotency?.ttlMs ?? 24 * 60 * 60 * 1000,
          options.idempotency?.maxEntries ?? 10_000,
        )

  const needsPerson = [...byId.values()].filter(
    (capability) => capability.kind === "action" && (capability.owner === "user" || capability.confirm),
  )
  if (options.grants === undefined && needsPerson.length && isProduction()) {
    throw new TypeError(
      `Route SDK: ${listIds(needsPerson)} need${needsPerson.length === 1 ? "s" : ""} the person, ` +
        "but delegation grants are off, so any in-page agent can claim to be them. Pass `grants` " +
        "(docs/design/008), or `grants: false` to run without them anyway.",
    )
  }
  const gate: GrantGate | undefined = options.grants ? createGrantGate(options.grants, byId) : undefined
  const events = options.events ?? createMemoryEventBus()
  const store = options.store
  if (store) assertStoreContract(store)
  const workflow = capabilities.find(isWorkflow)
  if (workflow && !store)
    throw new TypeError(`Workflow "${workflow.id}" needs a store: pass \`store\` to createRouteHandler.`)

  const resolveContext = async (request: Request): Promise<ResolvedContext<Context>> =>
    options.context
      ? await options.context(request)
      : { principal: { authenticated: false }, ctx: undefined as Context }

  const readActor = (request: Request): ActorKind | undefined => {
    const value = request.headers.get(ACTOR_HEADER)
    return value === "user" || value === "agent" ? value : undefined
  }

  /** Run a grant check; a failing grant store refuses the call rather than letting it through. */
  async function guarded<T>(check: () => Promise<T>): Promise<T | Refusal> {
    try {
      return await check()
    } catch (error) {
      console.error("Route SDK: the grant store failed.", error)
      return [
        503,
        { status: "error", error: { code: "grant_store_unavailable", message: "Could not check the grant." } },
      ]
    }
  }

  /** For a call with grants on: the principal to run as, or the refusal. */
  async function admitCaller(
    request: Request,
    principal: Principal,
    capability: Capability,
  ): Promise<{ principal: Principal } | Refusal> {
    if (!gate) return { principal }
    if (principal.actor === "agent") return guarded(() => gate.admitAgent(request, principal, capability.id))
    if (capability.kind !== "action") return { principal }
    const refused = await guarded(async () =>
      (await gate.needsTicket(capability, principal)) ? gate.takeTicket(request, principal, capability.id) : undefined,
    )
    return refused ?? { principal }
  }

  const sameOrigin = (request: Request, url: URL): boolean => {
    const origin = request.headers.get("origin")
    if (origin) return origin === url.origin || (options.allowedOrigins?.includes(origin) ?? false)
    // Browsers always send Origin on POST; fall back to Fetch Metadata if a proxy stripped it.
    return request.headers.get("sec-fetch-site") === "same-origin"
  }

  async function discover(request: Request, url: URL): Promise<Response> {
    const actor = readActor(request) ?? "agent"
    const q = url.searchParams.get("q")?.toLowerCase().trim()
    const { principal: base } = await resolveContext(request)
    let principal: Principal = { ...base, actor }
    let scopes: string[] | undefined
    if (gate && actor === "agent") {
      const held = await gate.scopesOf(request, principal).catch((error: unknown) => {
        console.error("Route SDK: the grant store failed.", error)
        return { scopes: [], principal }
      })
      scopes = held.scopes
      principal = held.principal
    }

    const entries: DiscoverEntry[] = []
    for (const capability of byId.values()) {
      if (capability.owner === "system") continue
      if (q && !`${capability.id} ${capability.description}`.toLowerCase().includes(q)) continue
      const decision = await authorize(capability, principal)
      // Unlisted: only shown to callers who may use it.
      if (capability.listed === false && decision.type === "forbidden") continue
      const entry: DiscoverEntry = { ...toManifestEntry(capability), available: false }
      if (scopes) entry.granted = scopeMatches(scopes, capability.id)
      entries.push(
        decision.type === "forbidden"
          ? { ...entry, available: false, reason: decision.reason }
          : { ...entry, available: true, mode: decision.type },
      )
    }
    return json({ capabilities: entries })
  }

  /** Authorize and validate one call: the validated input, or the response that refuses it. */
  async function admit(
    capability: Capability,
    principal: Principal,
    input: unknown,
  ): Promise<{ value: unknown } | [number, ActResponse]> {
    const decision = await authorize(capability, principal)
    if (decision.type === "forbidden") {
      return [403, { status: "error", error: { code: "forbidden", message: `Not allowed (${decision.reason}).` } }]
    }
    if (decision.type === "handoff") {
      // Nothing runs: a human must perform this through one of its surfaces.
      return [
        202,
        {
          status: "handoff",
          reason: decision.reason,
          capability: capability.id,
          surfaces: capability.surfaces ?? [],
        },
      ]
    }

    const result = await capability.input["~standard"].validate(input ?? {})
    if (result.issues) {
      return [
        422,
        {
          status: "error",
          error: {
            code: "invalid_input",
            message: "Input failed validation.",
            issues: normalizeIssues(result.issues),
          },
        },
      ]
    }

    return { value: result.value }
  }

  /** Authorize, validate and run one call. Never throws. */
  async function evaluate(
    capability: Capability,
    principal: Principal,
    ctx: Context,
    input: unknown,
  ): Promise<[number, ActResponse]> {
    const admitted = await admit(capability, principal, input)
    return Array.isArray(admitted) ? admitted : runHandler(capability, principal, ctx, admitted.value)
  }

  /** Run an admitted call's handler on its validated input. Never throws. */
  async function runHandler(
    capability: Capability,
    principal: Principal,
    ctx: Context,
    value: unknown,
  ): Promise<[number, ActResponse]> {
    try {
      const output = await capability.handler(value, { principal, ctx })
      return [200, { status: "ok", output: output ?? null }]
    } catch (error) {
      if (error instanceof RouteError) {
        return [error.status, { status: "error", error: { code: error.code, message: error.message } }]
      }
      options.onError?.(error, capability)
      return [500, { status: "error", error: { code: "internal_error", message: "The capability failed." } }]
    }
  }

  const publishCompleted = (capability: Capability, principal: Principal) =>
    events.publish({
      type: "action.completed",
      capability: capability.id,
      ...(principal.userId ? { userId: principal.userId } : {}),
    })

  const engine = store
    ? createWorkflowEngine<Context>({
        store,
        capabilities: byId,
        evaluate,
        completed: publishCompleted,
        onError: (error, capability) => options.onError?.(error, capability),
        ...(gate ? { grantActive: (userId: string, grantId: string) => gate.isActive(userId, grantId) } : {}),
      })
    : undefined

  /**
   * Refuses a workflow that doesn't exist or isn't the principal's, with the same answer: an id alone reveals nothing.
   * An agent's grant must also cover the workflow's first capability, as it would to call it.
   */
  async function ownWorkflow(id: string, principal: Principal): Promise<Response | undefined> {
    if (!engine) return fail(404, "not_found", "Workflows need a store.")
    let owner: { exists: boolean; owner?: string; root?: string }
    try {
      owner = await engine.ownerOf(id)
    } catch (error) {
      // No capability to hand onError: this is a read of the workflow itself.
      console.error("Route SDK: could not read workflow", id, error)
      return fail(503, "store_unavailable", "Could not read the workflow.")
    }
    if (!owner.exists || !principal.userId || owner.owner !== principal.userId) {
      return fail(404, "unknown_workflow", "No such workflow.")
    }
    if (principal.grant && !(owner.root && scopeMatches(principal.grant.scopes, owner.root))) {
      return fail(403, "grant_scope", "The grant doesn't cover this workflow.")
    }
    return undefined
  }

  async function workflowEvents(request: Request, url: URL, id: string): Promise<Response> {
    if (!store || !engine) return fail(404, "not_found", "Workflows need a store.")
    if (!sameOrigin(request, url)) return fail(403, "cross_origin", "Cross-origin requests are not allowed.")
    const audience = readActor(request)
    if (!audience) return fail(400, "missing_actor", `Set the "${ACTOR_HEADER}" header to "user" or "agent".`)
    const afterParam = url.searchParams.get("after") ?? "0"
    const after = Number(afterParam)
    if (!/^\d+$/.test(afterParam) || !Number.isSafeInteger(after)) {
      return fail(400, "invalid_after", "after must be a non-negative integer.")
    }

    const { principal: base } = await resolveContext(request)
    let principal: Principal = { ...base, actor: audience }
    if (gate && audience === "agent") {
      const admitted = await guarded(() => gate.admitAgent(request, principal))
      if (isRefusal(admitted)) return json(admitted[1], admitted[0])
      principal = admitted.principal
    }
    const refused = await ownWorkflow(id, principal)
    if (refused) return refused

    /**
     * Whether the caller may still read the workflow, checked before each new event: the session may have ended,
     * or the agent's grant expired or been revoked, since the stream opened. Events are rare, so this is cheap.
     */
    const stillReads = async (): Promise<ActResponse | undefined> => {
      const { principal: current } = await resolveContext(request)
      let next: Principal = { ...current, actor: audience }
      if (gate && audience === "agent") {
        const admitted = await guarded(() => gate.admitAgent(request, next))
        if (isRefusal(admitted)) return admitted[1]
        next = admitted.principal
      }
      return next.userId === principal.userId
        ? undefined
        : { status: "error", error: { code: "unknown_workflow", message: "No such workflow." } }
    }
    const grantId = principal.grant?.id

    return sseStream(
      async (sink) => {
        const end = (response: ActResponse) => {
          sink.send("error", response)
          sink.close()
        }
        // One at a time, so events keep their order while each waits for its check. Nothing runs before `ready`.
        let markReady!: () => void
        let queue = new Promise<void>((resolve) => (markReady = resolve))
        // A revoke through this server ends the stream at once, without waiting for the next event. Listen before
        // reading the past, so a revoke meanwhile isn't missed.
        const stopRevokes = grantId
          ? events.subscribe((event) => {
              if (event.type === "grant.revoked" && event.grantId === grantId) {
                queue = queue.then(() => end(grantRevoked))
              }
            })
          : () => {}

        // Past events first, then `ready`, then live from the last one read: subscribe replays anything appended
        // in between, so nothing is lost or repeated whatever the store.
        let seq = after
        for await (const event of readProjected(store, id, { audience, after })) {
          if (sink.signal.aborted) return stopRevokes
          sink.send("event", event)
          seq = event.seq
        }
        sink.send("ready", { seq })
        markReady()

        const forward = (event: ProjectedEvent) => {
          queue = queue.then(async () => {
            if (sink.signal.aborted) return
            const lost = await stillReads().catch((error: unknown) => {
              console.error("Route SDK: could not check a workflow stream's access.", error)
              return internalError
            })
            if (lost) end(lost)
            else sink.send("event", event)
          })
        }
        // A subscription the store can't keep ends the stream, so the client reconnects instead of waiting.
        const stopEvents = subscribeProjected(store, id, { audience, after: seq }, forward, (error) => {
          console.error(`Route SDK: the store stopped delivering workflow "${id}".`, error)
          queue = queue.then(() => end(storeLost))
        })
        return () => {
          stopEvents()
          stopRevokes()
        }
      },
      { ...(options.liveHeartbeatMs ? { heartbeatMs: options.liveHeartbeatMs } : {}), signal: request.signal },
    )
  }

  async function live(request: Request, url: URL, id: string): Promise<Response> {
    if (!sameOrigin(request, url)) return fail(403, "cross_origin", "Cross-origin requests are not allowed.")
    const actor = readActor(request)
    if (!actor) return fail(400, "missing_actor", `Set the "${ACTOR_HEADER}" header to "user" or "agent".`)
    const capability = byId.get(id)
    if (!capability || capability.kind !== "query" || capability.owner === "system") {
      return fail(404, "unknown_capability", `No query named "${id}".`)
    }
    if (!capability.live) return fail(400, "not_live", `"${id}" is not a live query.`)

    // In the body, never the URL, which proxies and access logs keep.
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return fail(415, "unsupported_media_type", "Expected application/json.")
    }
    let input: unknown
    try {
      input = ((await request.json()) as { input?: unknown } | null)?.input ?? {}
    } catch {
      return fail(400, "invalid_json", "Request body is not valid JSON.")
    }

    // The subscriber's user, as of the last run: an id in `invalidatedBy` re-runs only for that user's actions.
    let subscriber: string | undefined
    // The grant the last run held, if any: its revoke ends the stream at once.
    let heldGrant: string | undefined
    // Resolved again on every run: the request's session may have ended since the stream opened.
    const evaluateNow = async (): Promise<[number, ActResponse]> => {
      const { principal: base, ctx } = await resolveContext(request)
      subscriber = base.userId
      // Checked on every run: the grant may have expired or been revoked since the stream opened.
      const admitted = await admitCaller(request, { ...base, actor }, capability)
      if (isRefusal(admitted)) return admitted
      heldGrant = admitted.principal.grant?.id
      return evaluate(capability, admitted.principal, ctx, input)
    }

    const [status, first] = await evaluateNow()
    if (first.status !== "ok") return json(first, status)

    const everyone = new Set<string>()
    const sameUser = new Set<string>()
    for (const invalidator of capability.invalidatedBy ?? []) {
      if (typeof invalidator === "string") sameUser.add(invalidator)
      else everyone.add(invalidator.capability)
    }
    return sseStream(
      (sink) => {
        sink.send("result", first)
        let running = false
        let dirty = false
        const rerun = async () => {
          if (running) {
            dirty = true
            return
          }
          running = true
          try {
            do {
              dirty = false
              let code: number
              let response: ActResponse
              try {
                ;[code, response] = await evaluateNow()
              } catch (error) {
                options.onError?.(error, capability)
                ;[code, response] = [
                  500,
                  { status: "error", error: { code: "internal_error", message: "The capability failed." } },
                ]
              }
              if (sink.signal.aborted) return
              if (response.status === "ok") {
                sink.send("result", response)
              } else {
                sink.send("error", response)
                // Lost the right to read it, or must now hand off: this stream is over.
                if (code === 401 || code === 403 || code === 202) return sink.close()
              }
            } while (dirty)
          } finally {
            running = false
          }
        }
        return events.subscribe((event) => {
          if (event.type === "grant.revoked") {
            if (event.grantId !== heldGrant) return
            sink.send("error", grantRevoked)
            return sink.close()
          }
          if (everyone.has(event.capability) || (sameUser.has(event.capability) && event.userId === subscriber)) {
            void rerun()
          }
        })
      },
      { ...(options.liveHeartbeatMs ? { heartbeatMs: options.liveHeartbeatMs } : {}), signal: request.signal },
    )
  }

  async function run(request: Request, url: URL, kind: Capability["kind"]): Promise<Response> {
    if (!sameOrigin(request, url)) return fail(403, "cross_origin", "Cross-origin requests are not allowed.")
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return fail(415, "unsupported_media_type", "Expected application/json.")
    }
    const actor = readActor(request)
    if (!actor) return fail(400, "missing_actor", `Set the "${ACTOR_HEADER}" header to "user" or "agent".`)

    let body: { capability?: unknown; input?: unknown; idempotencyKey?: unknown; workflowId?: unknown }
    try {
      body = await request.json()
    } catch {
      return fail(400, "invalid_json", "Request body is not valid JSON.")
    }
    if (typeof body !== "object" || body === null || typeof body.capability !== "string") {
      return fail(400, "invalid_request", 'Expected { "capability": string, "input"?: unknown }.')
    }
    const capability = byId.get(body.capability)
    if (!capability || capability.kind !== kind || capability.owner === "system") {
      return fail(404, "unknown_capability", `No ${kind} named "${body.capability}".`)
    }

    if (
      body.workflowId !== undefined &&
      (typeof body.workflowId !== "string" || !/^[\w.:-]{1,128}$/.test(body.workflowId))
    ) {
      return fail(400, "invalid_workflow_id", "workflowId must be 1 to 128 letters, digits, or . _ : - characters.")
    }

    const { principal: base, ctx } = await resolveContext(request)
    const caller = await admitCaller(request, { ...base, actor }, capability)
    if (isRefusal(caller)) return json(caller[1], caller[0])
    const principal = caller.principal

    // A caller only continues a workflow the server gave it: one that exists and is its own. New ones get an id here.
    if (typeof body.workflowId === "string" && store && engine) {
      const refused = await ownWorkflow(body.workflowId, principal)
      if (refused) return refused
    }

    const recording =
      store && kind === "action"
        ? {
            store,
            workflowId: typeof body.workflowId === "string" ? body.workflowId : `wf_${crypto.randomUUID()}`,
            actor: actorOf(principal),
            key: (suffix: string) =>
              typeof body.idempotencyKey === "string" ? { idempotencyKey: `${body.idempotencyKey}:${suffix}` } : {},
          }
        : undefined
    const headers = recording ? { [WORKFLOW_HEADER]: recording.workflowId } : undefined

    const execute = async (): Promise<[number, ActResponse]> => {
      try {
        return await record()
      } catch (error) {
        if (!(error instanceof StoreError)) throw error
        options.onError?.(error.cause, capability)
        return [503, { status: "error", error: { code: "store_unavailable", message: "Could not record the call." } }]
      }
    }

    const record = async (): Promise<[number, ActResponse]> => {
      // Checked and validated before anything is recorded: history keeps validated input only.
      const admitted = await admit(capability, principal, body.input)
      if (recording && engine && isWorkflow(capability) && !Array.isArray(admitted)) {
        const result = await engine.start(recording.workflowId, capability, principal, ctx, admitted.value)
        if (result[1].status === "ok") publishCompleted(capability, principal)
        return result
      }

      if (Array.isArray(admitted) && admitted[1].status === "error") {
        // Refused or invalid: nothing ran. History keeps the refusal, never what was sent.
        if (recording) {
          try {
            await recording.store.append(recording.workflowId, [
              createEvent({
                workflowId: recording.workflowId,
                type: "action.failed",
                actor: recording.actor,
                capability,
                data: { error: { code: admitted[1].error.code, message: admitted[1].error.message } },
                ...recording.key("outcome"),
              }),
            ])
          } catch (error) {
            options.onError?.(error, capability)
          }
        }
        return admitted
      }

      const handingBack =
        recording && engine && actor === "user" && typeof body.workflowId === "string"
          ? await engine.hasOpenHandoff(body.workflowId, capability.id)
          : false

      if (recording) {
        try {
          await recording.store.append(recording.workflowId, [
            createEvent({
              workflowId: recording.workflowId,
              type: "action.requested",
              actor: recording.actor,
              capability,
              // A handoff isn't validated: what the agent proposed, which the person reviews.
              data: { input: Array.isArray(admitted) ? (body.input ?? {}) : admitted.value },
              ...recording.key("requested"),
            }),
          ])
        } catch (error) {
          // Nothing runs that the history can't show.
          options.onError?.(error, capability)
          return [503, { status: "error", error: { code: "store_unavailable", message: "Could not record the call." } }]
        }
      }

      const result = Array.isArray(admitted) ? admitted : await runHandler(capability, principal, ctx, admitted.value)
      const [, response] = result
      if (recording && engine && response.status === "handoff") {
        return [202, await engine.openHandoff(recording.workflowId, capability, response.reason)]
      }
      if (recording && engine && handingBack && response.status === "ok") {
        try {
          await engine.handBack(recording.workflowId, capability, principal, ctx, response.output)
        } catch (error) {
          // The person's action ran: report its real result, and the gap in history to the app.
          options.onError?.(error instanceof StoreError ? error.cause : error, capability)
        }
      } else if (recording && response.status !== "handoff") {
        try {
          await recording.store.append(recording.workflowId, [
            createEvent({
              workflowId: recording.workflowId,
              type: response.status === "ok" ? "action.completed" : "action.failed",
              actor: recording.actor,
              capability,
              data:
                response.status === "ok"
                  ? { output: response.output }
                  : { error: { code: response.error.code, message: response.error.message } },
              ...recording.key("outcome"),
            }),
          ])
        } catch (error) {
          // The action ran: report the call's real result, and the gap in history to the app.
          options.onError?.(error, capability)
        }
      }
      if (result[1].status === "ok" && kind === "action") publishCompleted(capability, principal)
      return result
    }

    const key = body.idempotencyKey
    if (kind === "action" && idempotency && key !== undefined) {
      if (typeof key !== "string" || key.length === 0 || key.length > 200) {
        return fail(
          400,
          "invalid_idempotency_key",
          "idempotencyKey must be a non-empty string of at most 200 characters.",
        )
      }
      // Whose key: the user, or for someone not signed in their session. An agent's replies are its grant's, so a
      // revoked grant gets nothing back. Without either, no replay: anonymous callers would share keys.
      const owner = principal.userId ?? (principal.sessionId ? `session:${principal.sessionId}` : undefined)
      if (!owner) {
        const [status, response] = await execute()
        return json(response, status, headers)
      }
      const scope = `${owner}:${actor}:${principal.grant?.id ?? ""}:${key}`
      const pending = idempotency.run(scope, capability, execute)
      if (pending === "conflict") {
        return fail(409, "idempotency_conflict", "This idempotency key was already used for another capability.")
      }
      const [status, response] = await pending
      return json(response, status, headers)
    }

    const [status, response] = await execute()
    return json(response, status, headers)
  }

  async function grantRoute(request: Request, url: URL, route: string): Promise<Response> {
    if (!gate) return fail(404, "not_found", "Delegation grants are off: pass `grants` to createRouteHandler.")
    if (!sameOrigin(request, url)) return fail(403, "cross_origin", "Cross-origin requests are not allowed.")
    const actor = readActor(request)
    if (!actor) return fail(400, "missing_actor", `Set the "${ACTOR_HEADER}" header to "user" or "agent".`)
    const { principal: base } = await resolveContext(request)
    let principal: Principal = { ...base, actor }

    const id = route.startsWith("/grants/") ? decodeURIComponent(route.slice("/grants/".length)) : undefined
    const method = request.method
    const methods = id !== undefined ? ["DELETE"] : route === "/tickets" ? ["POST"] : ["GET", "POST"]
    if (!methods.includes(method)) return fail(405, "method_not_allowed", `Use ${methods.join(" or ")}.`)
    // Only the person approves, lists, or asks for tickets, and revokes any of their grants.
    if (method !== "DELETE" && actor !== "user") {
      return fail(403, "user_only", "Only the person can do this, never an agent.")
    }
    // An agent gives back only the grant it holds: it shares the cookie with other in-page agents, and an agent
    // outside the page has no cookie at all. Its grant says whose it is.
    if (id !== undefined && actor === "agent") {
      const admitted = await guarded(() => gate.admitAgent(request, principal))
      if (Array.isArray(admitted)) return json(admitted[1], admitted[0])
      if (admitted.principal.grant?.id !== id) {
        return fail(403, "grant_not_held", "An agent can only revoke the grant it holds.")
      }
      principal = admitted.principal
    }

    let body: unknown
    if (method === "POST") {
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        return fail(415, "unsupported_media_type", "Expected application/json.")
      }
      try {
        body = await request.json()
      } catch {
        return fail(400, "invalid_json", "Request body is not valid JSON.")
      }
    }

    const result: [number, unknown] = await guarded((): Promise<[number, unknown]> =>
      id !== undefined
        ? gate.revoke(principal, id)
        : route === "/tickets"
          ? gate.issueTicket(principal, body)
          : method === "GET"
            ? gate.list(principal)
            : gate.mint(request, principal, body),
    )
    if (id !== undefined && result[0] === 200 && principal.userId) {
      events.publish({ type: "grant.revoked", grantId: id, userId: principal.userId })
    }
    return json(result[1], result[0])
  }

  const handler = (async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url)
    if (!handler.matches(url.pathname)) return undefined

    if (url.pathname === manifestPath) {
      if (request.method !== "GET" && request.method !== "HEAD") return fail(405, "method_not_allowed", "Use GET.")
      return new Response(request.method === "HEAD" ? null : manifestBody, {
        headers: { "content-type": "application/json", "cache-control": "public, max-age=300" },
      })
    }

    const route = url.pathname.slice(basePath.length)
    if (route === "/capabilities") {
      return request.method === "GET" ? discover(request, url) : fail(405, "method_not_allowed", "Use GET.")
    }
    if (route === "/act" || route === "/query") {
      return request.method === "POST"
        ? run(request, url, route === "/act" ? "action" : "query")
        : fail(405, "method_not_allowed", "Use POST.")
    }
    if (route === "/tickets" || route === "/grants" || route.startsWith("/grants/")) {
      return grantRoute(request, url, route)
    }
    const workflowRoute = /^\/workflows\/([^/]+)\/events$/.exec(route)
    if (workflowRoute?.[1]) {
      return request.method === "GET"
        ? workflowEvents(request, url, decodeURIComponent(workflowRoute[1]))
        : fail(405, "method_not_allowed", "Use GET.")
    }
    if (route.startsWith("/live/")) {
      // QUERY (an IETF draft: a safe method with a body) where it gets through, POST elsewhere.
      return request.method === "POST" || request.method === "QUERY"
        ? live(request, url, decodeURIComponent(route.slice("/live/".length)))
        : fail(405, "method_not_allowed", "Use POST or QUERY.")
    }
    return fail(404, "not_found", "Unknown Route SDK endpoint.")
  }) as RouteHandler

  handler.matches = (pathname) => pathname === manifestPath || pathname.startsWith(`${basePath}/`)
  handler.revokeGrants = async (userId) => {
    if (!gate) throw new Error("Route SDK: revokeGrants needs delegation grants: pass `grants` to createRouteHandler.")
    const ids = await gate.revokeAll(userId)
    for (const grantId of ids) events.publish({ type: "grant.revoked", grantId, userId })
    return ids
  }
  return handler
}
