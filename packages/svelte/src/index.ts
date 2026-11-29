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

export interface UseCapabilityOptions {
  /**
   * For a live query: keep `result` current with each push while the component reads it. Pass `input` as a
   * getter (`() => ({ field })`) and the subscription restarts when the value it returns changes.
   */
  live?: boolean
  /** The live query's input, or a getter for it. */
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
  const runtime = getRouteRuntime()
  let inFlight = 0
  let result: ActResponse | null = null
  let update: (() => void) | undefined

  // Live: the subscription runs while something reads `pending` or `result` in an effect (a template, `$derived`),
  // so it starts in the browser only and stops when the component goes away.
  let live: { key: string; stop: () => void; pending: boolean } | undefined
  const follow = () => {
    if (!options.live) return
    // Read where the caller reads `result`: a getter input is tracked by that same effect.
    const value: unknown = typeof options.input === "function" ? (options.input as () => unknown)() : options.input
    const inputKey = JSON.stringify(value ?? {})
    if (live?.key === inputKey) return
    live?.stop()
    const current = { key: inputKey, stop: () => {}, pending: true }
    live = current
    current.stop = followLive(
      runtime.live(id, JSON.parse(inputKey), { actor: "user" }),
      (response) => {
        result = response
        current.pending = false
        update?.()
      },
      () => {
        current.pending = false
        update?.()
      },
    )
  }
  const subscribe = createSubscriber((notify) => {
    update = notify
    follow()
    return () => {
      update = undefined
      live?.stop()
      live = undefined
    }
  })
  const read = () => {
    subscribe()
    if (update) follow()
  }

  return {
    get pending() {
      read()
      return inFlight > 0 || Boolean(live?.pending)
    },
    get result() {
      read()
      return result
    },
    async run(input, call = {}) {
      inFlight++
      update?.()
      try {
        result = await runtime.call(kind, id, input, {
          actor: actorFromSource(call.source),
          ...(call.idempotencyKey ? { idempotencyKey: call.idempotencyKey } : {}),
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
  const runtime = getRouteRuntime()
  onMount(() => runtime.agent.onEvent(listener))
}
