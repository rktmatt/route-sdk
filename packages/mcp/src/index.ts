import { createMcpHandler, Server, type CallToolResult, type Tool } from "@modelcontextprotocol/server"
import {
  ACTOR_HEADER,
  createWorkflowFold,
  DEFAULT_BASE_PATH,
  GRANT_HEADER,
  toolName,
  WORKFLOW_PARAM,
  type ActResponse,
  type DiscoverEntry,
  type ProjectedEvent,
  type WorkflowState,
} from "@route-sdk/core"
import type { RouteHandler } from "@route-sdk/server"

export interface RouteMcpOptions {
  /** The app's Route SDK handler, from `createRouteHandler`. Its `grants` need `principal` (docs/design/011). */
  handler: RouteHandler
  /** The handler's `basePath`. Defaults to `/_route`. */
  basePath?: string
  /** The server's name and version in the MCP handshake. */
  name?: string
  version?: string
  /**
   * Origin of the app, for the links a handoff returns. Defaults to the MCP request's own origin, which is wrong
   * behind a proxy that rewrites it.
   */
  origin?: string
}

/** The tool an agent calls to see whether the person has finished a handoff. */
export const RESUME_TOOL = "route_resume"

const RESUME: Tool = {
  name: RESUME_TOOL,
  description:
    "Read the state of a workflow that waits for the person, from the workflowId a handoff returned: still waiting, completed with its output, or failed.",
  inputSchema: {
    type: "object",
    properties: { workflowId: { type: "string", description: "The workflowId a handoff returned." } },
    required: ["workflowId"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}

const text = (value: unknown): CallToolResult["content"] => [
  { type: "text", text: typeof value === "string" ? value : JSON.stringify(value) },
]

const refusal = (code: string, message: string): CallToolResult => ({
  isError: true,
  content: text(`${code}: ${message}`),
  structuredContent: { status: "error", error: { code, message } },
})

const bearer = (request: Request): string | undefined =>
  /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1]

/** Read a workflow's past events from its stream, up to `ready`, and fold them as the agent may see them. */
async function readWorkflow(workflowId: string, body: ReadableStream<Uint8Array>): Promise<WorkflowState> {
  const fold = createWorkflowFold(workflowId)
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let end: number
      while ((end = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const lines = frame.split("\n")
        const event = lines
          .find((line) => line.startsWith("event:"))
          ?.slice(6)
          .trim()
        const data = lines
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n")
        if (event === "ready") return fold.state
        if (event === "event") fold.apply(JSON.parse(data) as ProjectedEvent)
      }
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  return fold.state
}

/**
 * An MCP server, over Streamable HTTP, for agents outside the page (docs/design/011). The agent authenticates with
 * a user-bound delegation grant as a bearer token; each capability the grant covers is a tool, and every call goes
 * through the handler as that agent, with the same permission, grant, secret-field and history rules as in the page.
 *
 * ```ts
 * const mcp = createRouteMcp({ handler })
 * // Mount it on a path of your choosing, such as POST /mcp:
 * app.all("/mcp", (c) => mcp(c.req.raw))
 * ```
 */
export function createRouteMcp(options: RouteMcpOptions): (request: Request) => Promise<Response> {
  const basePath = (options.basePath ?? DEFAULT_BASE_PATH).replace(/\/$/, "")
  const info = { name: options.name ?? "route-sdk", version: options.version ?? "0.0.0" }

  function server(request: Request, token: string): Server {
    const url = new URL(request.url)
    const appOrigin = options.origin ?? url.origin

    /** One call to the handler, as the agent with this grant. No cookie: the grant says who the user is. */
    const call = async (path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}) => {
      const response = await options.handler(
        new Request(`${url.origin}${basePath}${path}`, {
          method: init.method ?? (init.body === undefined ? "GET" : "POST"),
          headers: {
            origin: url.origin,
            [ACTOR_HEADER]: "agent",
            [GRANT_HEADER]: token,
            ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
          ...(init.signal ? { signal: init.signal } : {}),
        }),
      )
      if (!response) throw new Error(`The Route SDK handler doesn't serve ${basePath}${path}: check basePath.`)
      return response
    }

    const tools = async (): Promise<DiscoverEntry[]> => {
      const body = (await (await call("/capabilities")).json()) as { capabilities?: DiscoverEntry[] }
      return (body.capabilities ?? []).filter((entry) => entry.available && entry.granted === true)
    }

    const link = (entry: Extract<ActResponse, { status: "handoff" }>): string => {
      const surface = entry.surfaces.find((s) => s.kind === "page" && s.href) ?? entry.surfaces.find((s) => s.href)
      const href = new URL(surface?.href ?? "/", appOrigin)
      // The page continues this workflow, so the agent's route_resume sees it finish (review 9.1).
      if (entry.workflowId) href.searchParams.set(WORKFLOW_PARAM, entry.workflowId)
      return href.href
    }

    const mcp = new Server(info, {
      capabilities: { tools: {} },
      instructions:
        "Each tool is one capability of the app, run as the person who connected you, within what they allowed. Some actions are theirs to finish: those return a link to give them, and a workflowId to check with route_resume.",
    })

    mcp.setRequestHandler("tools/list", async () => ({
      tools: [
        ...(await tools()).map((entry): Tool => ({
          name: toolName(entry.id),
          ...(entry.title ? { title: entry.title } : {}),
          description:
            entry.mode === "handoff"
              ? `${entry.description} The person finishes this one in the app: calling it returns a link for them.`
              : entry.description,
          inputSchema: (entry.inputSchema as Tool["inputSchema"] | null) ?? { type: "object" },
          annotations: {
            readOnlyHint: entry.annotations.readOnlyHint,
            destructiveHint: entry.irreversible === true,
            openWorldHint: false,
          },
        })),
        RESUME,
      ],
    }))

    mcp.setRequestHandler("tools/call", async (call_, ctx) => {
      const { name, arguments: args = {} } = call_.params
      const signal = (ctx as { mcpReq?: { signal?: AbortSignal } }).mcpReq?.signal
      if (name === RESUME_TOOL) {
        const workflowId = (args as { workflowId?: unknown }).workflowId
        if (typeof workflowId !== "string" || !workflowId) return refusal("invalid_input", "workflowId is required.")
        const response = await call(`/workflows/${encodeURIComponent(workflowId)}/events`, signal ? { signal } : {})
        if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
          const body = (await response.json().catch(() => null)) as ActResponse | null
          return body?.status === "error"
            ? refusal(body.error.code, body.error.message)
            : refusal("bad_response", `Unexpected response (HTTP ${response.status}).`)
        }
        const state = await readWorkflow(workflowId, response.body)
        return { content: text(state), structuredContent: { ...state } }
      }

      const entry = (await tools()).find((t) => toolName(t.id) === name)
      if (!entry) return refusal("unknown_tool", `No tool named "${name}" for this grant.`)
      const response = await call(entry.kind === "action" ? "/act" : "/query", {
        body: { capability: entry.id, input: args },
        ...(signal ? { signal } : {}),
      })
      const body = (await response.json().catch(() => null)) as ActResponse | null
      if (!body) return refusal("bad_response", `Unexpected response (HTTP ${response.status}).`)
      if (body.status === "ok") {
        const output = body.output
        return {
          content: text(output ?? null),
          ...(output && typeof output === "object" && !Array.isArray(output) ? { structuredContent: output } : {}),
        }
      }
      if (body.status === "error") return refusal(body.error.code, body.error.message)
      const href = link(body)
      return {
        content: text(
          `The person must finish "${body.capability}" in the app (${body.reason === "confirm" ? "it needs their confirmation" : "only they may do it"}). Give them this link: ${href}${body.workflowId ? `. Then call ${RESUME_TOOL} with workflowId "${body.workflowId}" to see when it is done.` : ""}`,
        ),
        structuredContent: {
          status: "handoff",
          capability: body.capability,
          reason: body.reason,
          url: href,
          ...(body.workflowId ? { workflowId: body.workflowId } : {}),
        },
      }
    })

    return mcp
  }

  return async (request) => {
    const token = bearer(request)
    if (!token) {
      return Response.json(
        {
          error: "unauthorized",
          error_description: "Send a delegation grant from the app as Authorization: Bearer <token>.",
        },
        { status: 401, headers: { "www-authenticate": 'Bearer realm="route-sdk"' } },
      )
    }
    return createMcpHandler(() => server(request, token), { responseMode: "json" }).fetch(request)
  }
}
