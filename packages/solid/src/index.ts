import {
  actorFromSource,
  createRouteRuntime,
  followLive,
  type ActResponse,
  type RouteAgent,
  type RouteEvent,
  type RouteRuntime,
  type RouteRuntimeOptions,
  type SurfaceOpeners,
} from "@route-sdk/client"
import {
  createComponent,
  createContext,
  createEffect,
  createSignal,
  onSettled,
  untrack,
  useContext,
  type Accessor,
  type Element,
  type ParentProps,
} from "solid-js"

const RouteRuntimeContext = createContext<RouteRuntime | null>(null)

export type RouteSdkProviderProps = ParentProps<RouteRuntimeOptions & { runtime?: RouteRuntime }>

/** Provides the Route SDK runtime to its children. Props are read once. */
export function RouteSdkProvider(props: RouteSdkProviderProps): Element {
  const runtime = untrack(() => props.runtime ?? createRouteRuntime(props))
  return createComponent(RouteRuntimeContext, {
    value: runtime,
    get children() {
      return props.children
    },
  })
}

export function useRouteRuntime(): RouteRuntime {
  const runtime = useContext(RouteRuntimeContext)
  if (!runtime) throw new Error("Route SDK is not installed. Wrap your app in <RouteSdkProvider>.")
  return runtime
}

export function useRouteAgent(): RouteAgent {
  return useRouteRuntime().agent
}

// Solid 2 runs a component body's `onCleanup` once it has rendered: teardown that must last as long as
// the component goes in `onSettled`, which also keeps these registrations out of server rendering.

/** Register how this component can open a surface, while it is mounted. */
export function useSurface(id: string, openers: SurfaceOpeners): void {
  const runtime = useRouteRuntime()
  onSettled(() => runtime.registerSurface(id, openers))
}

export interface UseCapability {
  run: (input: unknown, options?: { source?: string; idempotencyKey?: string }) => Promise<ActResponse>
  pending: Accessor<boolean>
  result: Accessor<ActResponse | null>
}

export interface UseCapabilityOptions {
  /**
   * For a live query: subscribe once mounted and keep `result` current with each push. Pass `input` as an
   * accessor and the subscription restarts when its value changes. It ends when the owner is disposed.
   */
  live?: boolean
  /** The live query's input, or an accessor for it. */
  input?: unknown
}

/**
 * Call a capability from the app's own UI.
 * Pass the UI SDK change `source`: a press made by an agent runs as the agent,
 * so a user-owned capability hands off instead of running.
 */
export function useCapability(
  id: string,
  kind: "action" | "query" = "action",
  options: UseCapabilityOptions = {},
): UseCapability {
  if (options.live && kind !== "query") throw new TypeError(`useCapability("${id}"): only queries can be live.`)
  const runtime = useRouteRuntime()
  const [inFlight, setInFlight] = createSignal(0)
  const [livePending, setLivePending] = createSignal(false)
  const [result, setResult] = createSignal<ActResponse | null>(null)

  if (options.live) {
    const { input } = options
    // Effects don't run during server rendering. The key compares inputs by value.
    createEffect(
      () => JSON.stringify((typeof input === "function" ? (input as Accessor<unknown>)() : input) ?? {}),
      (key) => {
        setLivePending(true)
        return followLive(
          runtime.live(id, JSON.parse(key), { actor: "user" }),
          (response) => {
            setResult(() => response)
            setLivePending(false)
          },
          () => setLivePending(false),
        )
      },
    )
  }

  async function run(input: unknown, call: { source?: string; idempotencyKey?: string } = {}): Promise<ActResponse> {
    setInFlight((n) => n + 1)
    try {
      const response = await runtime.call(kind, id, input, {
        actor: actorFromSource(call.source),
        ...(call.idempotencyKey ? { idempotencyKey: call.idempotencyKey } : {}),
      })
      setResult(() => response)
      return response
    } finally {
      setInFlight((n) => n - 1)
    }
  }

  return { run, pending: () => inFlight() > 0 || livePending(), result }
}

/**
 * Pre-fill a surface with what an agent proposed when its call was handed off to the user.
 * `apply` runs once the component has settled if a draft is waiting (after `options.after`, such as
 * loading current values), and again whenever a new one arrives. Secret fields are already removed;
 * treat the rest as untrusted input.
 */
export function useHandoffDraft(
  capability: string,
  apply: (draft: Record<string, unknown>) => void,
  options: { after?: () => Promise<unknown> } = {},
): void {
  const runtime = useRouteRuntime()
  onSettled(() => {
    let active = true
    const ready = options.after?.()
    const take = async () => {
      // If loading current values failed, the agent\'s proposal is still worth showing.
      await Promise.resolve(ready).catch(() => {})
      if (!active) return
      const draft = runtime.takeDraft(capability)
      if (draft) apply(draft)
    }
    void take()
    const stop = runtime.onDraft((id) => void (id === capability && take()))
    return () => {
      active = false
      stop()
    }
  })
}

/** Listen to capability lifecycle events on the page while mounted. */
export function useRouteEvent(listener: (event: RouteEvent) => void): void {
  const runtime = useRouteRuntime()
  onSettled(() => runtime.agent.onEvent(listener))
}
