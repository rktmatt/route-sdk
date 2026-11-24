import { createRouteAgent, type RouteAgent, type RouteAgentOptions, type SurfaceOpeners } from "@route-sdk/client"
import { inject, onScopeDispose, type App, type InjectionKey } from "vue"

export const routeAgentKey: InjectionKey<RouteAgent> = Symbol("route-sdk:agent")

export function createRouteSdk(options: RouteAgentOptions = {}): { agent: RouteAgent; install(app: App): void } {
  const agent = createRouteAgent(options)
  return {
    agent,
    install(app) {
      app.provide(routeAgentKey, agent)
    },
  }
}

export function useRouteAgent(): RouteAgent {
  const agent = inject(routeAgentKey)
  if (!agent) throw new Error("Route SDK is not installed. Call app.use(createRouteSdk()).")
  return agent
}

/** Register how this component tree can open a surface. Unregisters on scope dispose. */
export function useSurface(id: string, openers: SurfaceOpeners): void {
  const unregister = useRouteAgent().registerSurface(id, openers)
  onScopeDispose(unregister)
}
