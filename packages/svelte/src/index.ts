import {
  actorFromSource,
  createRouteRuntime,
  type ActResponse,
  type RouteAgent,
  type RouteEvent,
  type RouteRuntime,
  type RouteRuntimeOptions,
  type SurfaceOpeners,
} from "@route-sdk/client"
import { getContext, hasContext, onMount, setContext } from "svelte"
import { createSubscriber } from "svelte/reactivity"

const key = Symbol("route-sdk:runtime")

/**
 * Create the runtime and provide it to this component's children. Call it in the root component
 * (in SvelteKit, the root `+layout.svelte`), or pass `{ runtime }` to provide an existing one.
 */
export function setRouteSdk(options: RouteRuntimeOptions & { runtime?: RouteRuntime } = {}): RouteRuntime {
  const { runtime = createRouteRuntime(options) } = options
  setContext(key, runtime)
  return runtime
}

export function getRouteRuntime(): RouteRuntime {
  if (!hasContext(key)) throw new Error("Route SDK is not installed. Call setRouteSdk() in a parent component.")
  return getContext<RouteRuntime>(key)
}

export function getRouteAgent(): RouteAgent {
  return getRouteRuntime().agent
}

/** Register how this component can open a surface, while it is mounted. */
export function useSurface(id: string, openers: SurfaceOpeners): void {
  const runtime = getRouteRuntime()
  onMount(() => runtime.registerSurface(id, openers))
}

export interface UseCapability {
  run: (input: unknown, options?: { source?: string; idempotencyKey?: string }) => Promise<ActResponse>
  /** Reactive. Read it as `save.pending`: destructuring loses reactivity. */
  readonly pending: boolean
  /** Reactive. The last response. */
  readonly result: ActResponse | null
}

/**
 * Call a capability from the app's own UI.
 * Pass the UI SDK change `source`: a press made by an agent runs as the agent,
 * so a user-owned capability hands off instead of running.
 */
export function useCapability(id: string, kind: "action" | "query" = "action"): UseCapability {
  const runtime = getRouteRuntime()
  let inFlight = 0
  let result: ActResponse | null = null
  let update: (() => void) | undefined
  const subscribe = createSubscriber((notify) => {
    update = notify
    return () => (update = undefined)
  })

  return {
    get pending() {
      subscribe()
      return inFlight > 0
    },
    get result() {
      subscribe()
      return result
    },
    async run(input, options = {}) {
      inFlight++
      update?.()
      try {
        result = await runtime.call(kind, id, input, {
          actor: actorFromSource(options.source),
          ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        })
        return result
      } finally {
        inFlight--
        update?.()
      }
    },
  }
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
  const runtime = getRouteRuntime()
  onMount(() => {
    let active = true
    const ready = options.after?.()
    const take = async () => {
      await ready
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
  const runtime = getRouteRuntime()
  onMount(() => runtime.agent.onEvent(listener))
}
