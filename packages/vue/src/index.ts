import {
  actorFromSource,
  createRouteRuntime,
  type ActResponse,
  type RouteAgent,
  type RouteRuntime,
  type RouteRuntimeOptions,
  type SurfaceOpeners,
} from "@route-sdk/client"
import {
  inject,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  type App,
  type InjectionKey,
  type Ref,
  type ShallowRef,
} from "vue"

export const routeRuntimeKey: InjectionKey<RouteRuntime> = Symbol("route-sdk:runtime")

export function createRouteSdk(options: RouteRuntimeOptions = {}): {
  runtime: RouteRuntime
  agent: RouteAgent
  install(app: App): void
} {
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
        actor: actorFromSource(options.source),
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      })
      return result.value
    } finally {
      pending.value = false
    }
  }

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
  let mounted = false
  let ready: Promise<unknown> | undefined
  const take = async () => {
    await ready
    const draft = runtime.takeDraft(capability)
    if (draft) apply(draft)
  }
  onMounted(() => {
    mounted = true
    ready = options.after?.()
    void take()
  })
  onScopeDispose(runtime.onDraft((id) => void (id === capability && mounted && take())))
}
