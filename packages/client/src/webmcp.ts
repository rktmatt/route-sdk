import { toolName, type ActResponse, type DiscoverEntry, type ToolAnnotations } from "@route-sdk/core"
import { registerTools, type createAgent } from "@ui-sdk/core/agent"
import type { RouteAgent } from "./index.ts"

/** WebMCP `ModelContextTool`. */
export interface WebMcpTool {
  name: string
  title?: string
  description: string
  inputSchema?: Record<string, unknown>
  annotations?: Partial<ToolAnnotations>
  /** WebMCP passes a client object, which may carry no `signal`. */
  execute: (input: Record<string, unknown>, client?: { signal?: AbortSignal }) => Promise<unknown>
}

/** The part of WebMCP's `ModelContext` Route SDK uses. */
interface ModelContextLike {
  registerTool(tool: WebMcpTool, options?: { signal?: AbortSignal }): Promise<void> | void
}

/** `document.modelContext`, or the `navigator` getter older Chrome builds used. */
export function getModelContext(): ModelContextLike | undefined {
  if (typeof document === "undefined") return undefined
  const fromDocument = (document as { modelContext?: ModelContextLike }).modelContext
  const fromNavigator = (globalThis.navigator as { modelContext?: ModelContextLike } | undefined)?.modelContext
  return fromDocument ?? fromNavigator
}

export const OPEN_TOOL = "route_open"

const HANDOFF_NOTE =
  " The person must finish this themselves. Calling it opens the form for them, pre-filled with the non-secret values you send. Then stop and tell them what is left to do."

export function toolDescription(entry: DiscoverEntry): string {
  return entry.mode === "handoff" ? entry.description + HANDOFF_NOTE : entry.description
}

/** The entry's input schema, without secret fields when the person must finish the call. */
export function toolInputSchema(entry: DiscoverEntry): Record<string, unknown> {
  const schema = entry.inputSchema ?? { type: "object", properties: {} }
  if (entry.mode !== "handoff" || entry.secretFields.length === 0) return schema
  const secret = new Set(entry.secretFields)
  const properties = Object.fromEntries(
    Object.entries((schema.properties ?? {}) as Record<string, unknown>).filter(([name]) => !secret.has(name)),
  )
  const result: Record<string, unknown> = { ...schema, properties }
  if (Array.isArray(schema.required)) {
    result.required = schema.required.filter((name: unknown) => !secret.has(String(name)))
  }
  return result
}

/**
 * What `execute` resolves with. Expected failures resolve too: a rejection reaches the agent without its message.
 * A handoff's message says what happened to its form: open, opening, or not openable here.
 */
export function toolResult(
  response: ActResponse & { opened?: { surface: { id: string }; components: unknown[] }; openError?: string },
  label?: string,
): unknown {
  if (response.status === "ok") return { status: "ok", output: response.output }
  if (response.status === "error") return { status: "error", error: response.error }
  const form = response.opened
    ? "Its form is open for them."
    : response.openError
      ? `Its form couldn't be opened here: tell them to finish "${label ?? response.capability}" in the app.`
      : "Its form opens for them now."
  return {
    status: "handoff",
    reason: response.reason,
    message: `This needs the person. ${form} Do not retry or look for another way. Tell them what is left to do.`,
    ...(response.opened ? { surface: response.opened.surface.id, components: response.opened.components } : {}),
    ...(response.openError ? { openError: response.openError } : {}),
  }
}

type Allow = Parameters<typeof registerTools>[1]["allow"]

export interface WebMcpOptions {
  /** Also register UI SDK's `snapshot`, `act` and `query`. Defaults to true. */
  uiTools?: boolean
  /**
   * Decides each UI step the browser's agent asks for (UI SDK's `allow`).
   * The default refuses steps the page marked for a person, and allows the rest.
   */
  allow?: Allow
}

export interface WebMcpRegistration {
  /** Re-read discovery and replace the registered capability tools. */
  refresh(): Promise<void>
  /** Unregister every tool. */
  stop(): void
}

interface Deps {
  agent: RouteAgent
  ui: () => ReturnType<typeof createAgent>
  /** Discovery as the agent, without `agent.called` events: a refresh is not the agent's call. */
  discover: () => Promise<DiscoverEntry[]>
  /** When false, a handoff's navigation would unload the page mid-call, so it is deferred. */
  navigatesInPlace: boolean
}

const REFRESH_DEBOUNCE_MS = 250

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function registerWebMcp(deps: Deps, options: WebMcpOptions = {}): WebMcpRegistration {
  const context = getModelContext()
  if (!context) return { refresh: async () => {}, stop: () => {} }

  const stopUiTools =
    options.uiTools === false
      ? undefined
      : registerTools(deps.ui(), { allow: options.allow ?? ((step) => !step.confirm) })

  let controller: AbortController | undefined
  let queue = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  function register(tool: WebMcpTool, signal: AbortSignal): void {
    Promise.resolve()
      .then(() => context?.registerTool(tool, { signal }))
      .catch((error: { name?: string } | undefined) => {
        // NotAllowedError: the site's Permissions-Policy turned WebMCP off. AbortError: a refresh replaced it.
        if (error?.name !== "NotAllowedError" && error?.name !== "AbortError") {
          console.warn(`Route SDK: WebMCP could not register "${tool.name}".`, error)
        }
      })
  }

  async function execute(entry: DiscoverEntry, input: unknown, signal: AbortSignal | undefined): Promise<unknown> {
    const cancel = signal ? { signal } : {}
    try {
      if (entry.kind === "query") return toolResult(await deps.agent.query({ capability: entry.id, input, ...cancel }))
      return toolResult(
        await deps.agent.act({
          capability: entry.id,
          input,
          ...cancel,
          open: deps.navigatesInPlace ? true : "deferred",
        }),
        entry.title ?? entry.id,
      )
    } catch (error) {
      return { status: "error", error: { code: "internal_error", message: errorMessage(error) } }
    }
  }

  async function openTool(input: Record<string, unknown>): Promise<unknown> {
    try {
      const opened = await deps.agent.open(String(input.capability))
      return { status: "ok", surface: opened.surface.id, components: opened.components }
    } catch (error) {
      return { status: "error", error: { code: "open_failed", message: errorMessage(error) } }
    }
  }

  async function run(): Promise<void> {
    let entries: DiscoverEntry[]
    try {
      entries = await deps.discover()
    } catch {
      return // Keep the tools we have.
    }
    if (stopped) return
    controller?.abort()
    controller = new AbortController()
    const signal = controller.signal

    const available = entries.filter((entry) => entry.available)
    for (const entry of available) {
      register(
        {
          name: toolName(entry.id),
          ...(entry.title ? { title: entry.title } : {}),
          description: toolDescription(entry),
          inputSchema: toolInputSchema(entry),
          annotations: entry.annotations,
          execute: (input, client) => execute(entry, input, client?.signal),
        },
        signal,
      )
    }

    const openable = available.filter((entry) => entry.surfaces.length > 0)
    if (openable.length) {
      register(
        {
          name: OPEN_TOOL,
          description: `Opens the page or form where the person does one of these: ${openable
            .map((entry) => `${entry.id} (${entry.description})`)
            .join("; ")}. Use it to show the person something. It doesn't run anything.`,
          inputSchema: {
            type: "object",
            properties: { capability: { type: "string", enum: openable.map((entry) => entry.id) } },
            required: ["capability"],
          },
          annotations: { readOnlyHint: true, untrustedContentHint: true },
          execute: openTool,
        },
        signal,
      )
    }
  }

  function refresh(): Promise<void> {
    queue = queue.then(run, run)
    return queue
  }

  const stopEvents = deps.agent.onEvent((event) => {
    if (event.type !== "action.completed") return
    clearTimeout(timer)
    timer = setTimeout(() => void refresh(), REFRESH_DEBOUNCE_MS)
  })

  void refresh()

  return {
    refresh,
    stop() {
      stopped = true
      controller?.abort()
      stopUiTools?.()
      stopEvents()
      clearTimeout(timer)
    },
  }
}
