import {
  createRouteRuntime,
  type ActResponse,
  type RouteAgent,
  type RouteRuntime,
  type RouteRuntimeOptions,
  type SurfaceOpeners,
} from "@route-sdk/client"
import { inject, onScopeDispose, ref, shallowRef, type App, type InjectionKey, type Ref, type ShallowRef } from "vue"

export const routeRuntimeKey: InjectionKey<RouteRuntime> = Symbol("route-sdk:runtime")

export function createRouteSdk(options: RouteRuntimeOptions = {}): { runtime: RouteRuntime; agent: RouteAgent; install(app: App): void } {
  const runtime = createRouteRuntime(options)
  return {
    runtime,
    agent: runtime.agent,
    install(app) {
      app.provide(routeRuntimeKey, runtime)
    },
  }
}

export function useRouteRuntime(): RouteRuntime {
  const runtime = inject(routeRuntimeKey)
  if (!runtime) throw new Error("Route SDK is not installed. Call app.use(createRouteSdk()).")
  return runtime
}

export function useRouteAgent(): RouteAgent {
  return useRouteRuntime().agent
}

/** Register how this component tree can open a surface. Unregisters on scope dispose. */
export function useSurface(id: string, openers: SurfaceOpeners): void {
  onScopeDispose(useRouteRuntime().registerSurface(id, openers))
}

export interface UseCapability {
  run(input: unknown, options?: { source?: string; idempotencyKey?: string }): Promise<ActResponse>
  pending: Ref<boolean>
  result: ShallowRef<ActResponse | null>
}

/**
 * Call a capability from the app's own UI.
 * Pass the UI SDK change `source`: a press made by an agent runs as the agent,
 * so a user-owned capability hands off instead of running.
 */
export function useCapability(id: string, kind: "action" | "query" = "action"): UseCapability {
  const runtime = useRouteRuntime()
  const pending = ref(false)
  const result = shallowRef<ActResponse | null>(null)

  async function run(input: unknown, options: { source?: string; idempotencyKey?: string } = {}): Promise<ActResponse> {
    pending.value = true
    try {
      result.value = await runtime.call(kind, id, input, {
        actor: options.source === "agent" ? "agent" : "user",
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      })
      return result.value
    } finally {
      pending.value = false
    }
  }

  return { run, pending, result }
}
