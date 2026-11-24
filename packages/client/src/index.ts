/** Client-side opener for a surface. Resolves once the surface is mounted. */
export type SurfaceOpener = () => unknown | Promise<unknown>

export interface SurfaceOpeners {
  modal?: SurfaceOpener
  embedded?: SurfaceOpener
}

export interface RouteAgentOptions {
  /** Same-origin base path of the server handler. Defaults to `/_route`. */
  basePath?: string
  /** Navigation used when no client opener is registered. Defaults to a full page load. */
  navigate?: (href: string) => unknown | Promise<unknown>
  /** Expose the bridge on `window.routeSdk`. Off by default. */
  exposeOnWindow?: boolean
}

export interface RouteAgent {
  discover(query: string): Promise<unknown>
  open(capabilityId: string): Promise<unknown>
  act(request: { capability: string; input?: unknown }): Promise<unknown>
  registerSurface(id: string, openers: SurfaceOpeners): () => void
}

/**
 * Browser bridge. Will wrap UI SDK's `createAgent()` so an agent sees one object
 * spanning UI primitives and server capabilities (docs/design/001 §3, §5).
 */
export function createRouteAgent(options: RouteAgentOptions = {}): RouteAgent {
  const surfaces = new Map<string, SurfaceOpeners>()
  const notImplemented = (): Promise<never> => Promise.reject(new Error("Not implemented yet"))

  const agent: RouteAgent = {
    discover: notImplemented,
    open: notImplemented,
    act: notImplemented,
    registerSurface(id, openers) {
      surfaces.set(id, openers)
      return () => surfaces.delete(id)
    },
  }

  if (options.exposeOnWindow && typeof window !== "undefined") {
    Object.assign(window, { routeSdk: agent })
  }

  return agent
}
