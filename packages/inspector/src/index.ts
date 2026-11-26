import {
  createWorkflowFold,
  type Audience,
  type Checkpoint,
  type ExecutionStore,
  type ProjectedEvent,
  type WorkflowState,
} from "@route-sdk/core"
import { DEFAULT_BASE_PATH, foldWorkflow, type EngineState } from "@route-sdk/server"
import { differences } from "./compare.ts"
import { isLoopbackAddress, isLoopbackHost, requestHostname } from "./guard.ts"
import { inspectorPage } from "./page.ts"

export { isLoopbackAddress, isLoopbackHost } from "./guard.ts"

/** Where the inspector is mounted by default. */
export const INSPECTOR_PATH: string = `${DEFAULT_BASE_PATH}/inspector`

export interface InspectorOptions {
  store: ExecutionStore
  /** The path the inspector answers under. Defaults to `/_route/inspector`. */
  path?: string
}

/** What the mount knows about the connection, beyond the request. */
export interface InspectorRequestInfo {
  /** The socket's remote address. When given, only a loopback address is served. */
  remoteAddress?: string
}

export type InspectorHandler = ((request: Request, info?: InspectorRequestInfo) => Promise<Response | undefined>) & {
  /** Whether a path is the inspector's: a cheap check before building a `Request`. */
  matches(pathname: string): boolean
  readonly path: string
}

/** The rebuild at one seq (docs/design/009 §2). */
export interface Rebuild {
  seq: number
  /** The engine's state at `seq`, folded from the events as `system` reads them. */
  engine: EngineState
  /** What the agent's `resume()` would show at `seq`. */
  agent: WorkflowState
  /** The store's latest checkpoint against a rebuild from the events up to its seq, or null without one. */
  checkpoint: { seq: number; at: string; state: unknown; matches: boolean; differences: string[] } | null
  /** What the engine loads (the checkpoint, then the events after it) against a full rebuild of every event. */
  resume: { fromSeq: number; matches: boolean; differences: string[] } | null
}

const AUDIENCES: readonly Audience[] = ["system", "user", "agent"]

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  })

const failure = (status: number, code: string, message: string) => json({ error: { code, message } }, status)

async function collect(iterable: AsyncIterable<ProjectedEvent>): Promise<ProjectedEvent[]> {
  const events: ProjectedEvent[] = []
  for await (const event of iterable) events.push(event)
  return events
}

/**
 * Rebuild a workflow's state at `seq` from its events, without running any app code, and check the store's
 * checkpoint against it.
 */
export async function rebuild(store: ExecutionStore, workflowId: string, seq?: number): Promise<Rebuild> {
  const [system, agentView, checkpoint] = await Promise.all([
    collect(store.read(workflowId, { audience: "system" })),
    collect(store.read(workflowId, { audience: "agent" })),
    store.latest(workflowId),
  ])
  const last = system.at(-1)?.seq ?? 0
  const at = seq ?? last
  if (!Number.isInteger(at) || at < 0 || at > last) throw new RangeError(`seq must be between 0 and ${last}.`)

  const upTo = (limit: number) => system.filter((event) => event.seq <= limit)
  const agent = createWorkflowFold(workflowId)
  for (const event of agentView) if (event.seq <= at) agent.apply(event)

  return {
    seq: at,
    engine: foldWorkflow(upTo(at)).state,
    agent: agent.state,
    checkpoint: checkpoint ? compareCheckpoint(checkpoint, foldWorkflow(upTo(checkpoint.seq)).state) : null,
    resume: checkpoint ? compareResume(checkpoint, system) : null,
  }
}

function compareCheckpoint(checkpoint: Checkpoint, rebuilt: EngineState): NonNullable<Rebuild["checkpoint"]> {
  const found = differences(checkpoint.state, rebuilt)
  return { seq: checkpoint.seq, at: checkpoint.at, state: checkpoint.state, matches: !found.length, differences: found }
}

function compareResume(checkpoint: Checkpoint, events: ProjectedEvent[]): NonNullable<Rebuild["resume"]> {
  const resumed = foldWorkflow(events, { state: checkpoint.state as EngineState, seq: checkpoint.seq })
  const found = differences(resumed.state, foldWorkflow(events).state)
  return { fromSeq: checkpoint.seq, matches: !found.length, differences: found }
}

/**
 * The execution inspector as a fetch handler: a page and its JSON API (docs/design/009). It only reads, and only
 * answers `GET` from this machine: requests whose `Host` isn't a loopback name, or, when the mount passes it, whose
 * remote address isn't loopback. Under `NODE_ENV=production` it answers nothing. It shows every person's history,
 * secrets aside: mount it in development only.
 *
 * ```ts
 * const inspector = createInspector({ store })
 * // in a dev server: const response = await inspector(request, { remoteAddress })
 * ```
 */
export function createInspector(options: InspectorOptions): InspectorHandler {
  const { store } = options
  const path = (options.path ?? INSPECTOR_PATH).replace(/\/+$/, "")
  const api = `${path}/api/workflows`

  const matches = (pathname: string) => pathname === path || pathname.startsWith(`${path}/`)

  const handler = async (request: Request, info: InspectorRequestInfo = {}): Promise<Response | undefined> => {
    const url = new URL(request.url)
    if (!matches(url.pathname)) return undefined
    if (isProduction()) return undefined

    if (!isLoopbackHost(requestHostname(request))) {
      return failure(403, "not_local", "The inspector only answers on localhost.")
    }
    if (info.remoteAddress !== undefined && !isLoopbackAddress(info.remoteAddress)) {
      return failure(403, "not_local", "The inspector only answers requests from this machine.")
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } })
    }

    if (url.pathname === path || url.pathname === `${path}/`) {
      const nonce = crypto.randomUUID().replaceAll("-", "")
      return new Response(inspectorPage({ api, nonce }), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "content-security-policy": [
            "default-src 'none'",
            `script-src 'nonce-${nonce}'`,
            `style-src 'nonce-${nonce}'`,
            "connect-src 'self'",
            "frame-ancestors 'self'",
            "base-uri 'none'",
            "form-action 'none'",
          ].join("; "),
        },
      })
    }

    if (url.pathname === api) {
      if (!store.list) return json({ listing: false })
      try {
        const cursor = url.searchParams.get("cursor")
        return json({ listing: true, ...(await store.list(cursor ? { cursor } : {})) })
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) {
          return failure(400, "bad_request", error.message)
        }
        throw error
      }
    }

    const match = new RegExp(`^${escape(api)}/([^/]+)(/rebuild)?$`).exec(url.pathname)
    if (!match?.[1]) return failure(404, "not_found", "No such inspector path.")
    let workflowId: string
    try {
      workflowId = decodeURIComponent(match[1])
    } catch {
      return failure(400, "bad_request", "Malformed workflow id.")
    }

    if (match[2]) {
      const raw = url.searchParams.get("seq")
      const seq = raw === null || raw === "" ? undefined : Number(raw)
      try {
        const result = await rebuild(store, workflowId, seq)
        if (result.seq === 0 && !result.checkpoint) return unknown(workflowId)
        return json(result)
      } catch (error) {
        if (error instanceof RangeError) return failure(400, "bad_request", error.message)
        throw error
      }
    }

    const audience = (url.searchParams.get("audience") ?? "system") as Audience
    if (!AUDIENCES.includes(audience)) {
      return failure(400, "bad_request", `audience must be one of ${AUDIENCES.join(", ")}.`)
    }
    const [events, checkpoint] = await Promise.all([
      collect(store.read(workflowId, { audience })),
      store.latest(workflowId),
    ])
    if (!events.length && !checkpoint) return unknown(workflowId)
    return json({ workflowId, audience, events, checkpoint })
  }

  return Object.assign(handler, { matches, path })
}

const isProduction = () =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.NODE_ENV === "production"

const unknown = (workflowId: string) => failure(404, "unknown_workflow", `No events for workflow "${workflowId}".`)

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")
