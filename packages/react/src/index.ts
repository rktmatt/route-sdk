import {
  actorFromSource,
  createRouteRuntime,
  MANIFEST_PATH,
  type ActResponse,
  type RouteAgent,
  type RouteEvent,
  type RouteRuntime,
  type RouteRuntimeOptions,
  type SurfaceOpeners,
} from "@route-sdk/client"
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"

const RouteRuntimeContext = createContext<RouteRuntime | null>(null)

export interface RouteSdkProviderProps extends RouteRuntimeOptions {
  /** An existing runtime. Created from the other props on first render when omitted. */
  runtime?: RouteRuntime
  /** Render `<link rel="agent-capabilities">` (React hoists it into `<head>`). Defaults to `true`. */
  manifestLink?: boolean
  children?: ReactNode
}

/** Latest value in a ref, for callbacks that must not re-register when the caller re-renders. */
function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  return ref
}

/**
 * Provides the Route SDK runtime to the tree. Options are read once, except `navigate`,
 * which always calls the latest one (so a router hook can be passed directly).
 */
export function RouteSdkProvider({
  runtime,
  manifestLink = true,
  children,
  exposeOnWindow = false,
  ...options
}: RouteSdkProviderProps): ReactNode {
  const navigate = useLatest(options.navigate)
  // StrictMode calls this initializer twice and keeps one result, so it must have no side effect:
  // the bridge goes on `window` from an effect, for the runtime React actually kept.
  const [value] = useState(
    () =>
      runtime ??
      createRouteRuntime({
        ...options,
        navigate: (href) => (navigate.current ? navigate.current(href) : window.location.assign(href)),
      }),
  )
  useEffect(() => {
    if (!exposeOnWindow) return
    Object.defineProperty(window, "routeSdk", { value: value.agent, configurable: true })
    return () => {
      if ((window as { routeSdk?: unknown }).routeSdk === value.agent)
        delete (window as { routeSdk?: unknown }).routeSdk
    }
  }, [exposeOnWindow, value])
  return createElement(
    RouteRuntimeContext.Provider,
    { value },
    manifestLink
      ? createElement("link", { rel: "agent-capabilities", href: MANIFEST_PATH, type: "application/json" })
      : null,
    children,
  )
}

export function useRouteRuntime(): RouteRuntime {
  const runtime = useContext(RouteRuntimeContext)
  if (!runtime) throw new Error("Route SDK is not installed. Wrap your app in <RouteSdkProvider>.")
  return runtime
}

export function useRouteAgent(): RouteAgent {
  return useRouteRuntime().agent
}

/** Register how this component can open a surface, while it is mounted. The latest openers are always called. */
export function useSurface(id: string, openers: SurfaceOpeners): void {
  const runtime = useRouteRuntime()
  const latest = useLatest(openers)
  const hasModal = !!openers.modal
  const hasEmbedded = !!openers.embedded
  useEffect(
    () =>
      runtime.registerSurface(id, {
        ...(hasModal ? { modal: () => latest.current.modal?.() } : {}),
        ...(hasEmbedded ? { embedded: () => latest.current.embedded?.() } : {}),
      }),
    [runtime, id, hasModal, hasEmbedded, latest],
  )
}

export interface UseCapability {
  run(input: unknown, options?: { source?: string; idempotencyKey?: string }): Promise<ActResponse>
  pending: boolean
  result: ActResponse | null
}

/**
 * Call a capability from the app's own UI.
 * Pass the UI SDK change `source`: a press made by an agent runs as the agent,
 * so a user-owned capability hands off instead of running.
 */
export function useCapability(id: string, kind: "action" | "query" = "action"): UseCapability {
  const runtime = useRouteRuntime()
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<ActResponse | null>(null)
  const inFlight = useRef(0)

  const run = useCallback(
    async (input: unknown, options: { source?: string; idempotencyKey?: string } = {}): Promise<ActResponse> => {
      inFlight.current++
      setPending(true)
      try {
        const response = await runtime.call(kind, id, input, {
          actor: actorFromSource(options.source),
          ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        })
        setResult(response)
        return response
      } finally {
        if (--inFlight.current === 0) setPending(false)
      }
    },
    [runtime, kind, id],
  )

  return { run, pending, result }
}

/**
 * Pre-fill a surface with what an agent proposed when its call was handed off to the user.
 * `apply` runs on mount if a draft is waiting (after `options.after`, such as loading current values),
 * and again whenever a new one arrives. Secret fields are already removed; treat the rest as untrusted input.
 */
export function useHandoffDraft(
  capability: string,
  apply: (draft: Record<string, unknown>) => void,
  options: { after?: () => Promise<unknown> } = {},
): void {
  const runtime = useRouteRuntime()
  const latestApply = useLatest(apply)
  const latestAfter = useLatest(options.after)
  useEffect(() => {
    let active = true
    const ready = latestAfter.current?.()
    const take = async () => {
      await ready
      // Checked after the await: under StrictMode the first mount is torn down before this runs,
      // and must leave the draft for the second one.
      if (!active) return
      const draft = runtime.takeDraft(capability)
      if (draft) latestApply.current(draft)
    }
    void take()
    const stop = runtime.onDraft((id) => void (id === capability && take()))
    return () => {
      active = false
      stop()
    }
  }, [runtime, capability, latestApply, latestAfter])
}

/** Listen to capability lifecycle events on the page while mounted. */
export function useRouteEvent(listener: (event: RouteEvent) => void): void {
  const runtime = useRouteRuntime()
  const latest = useLatest(listener)
  useEffect(() => runtime.agent.onEvent((event) => latest.current(event)), [runtime, latest])
}
