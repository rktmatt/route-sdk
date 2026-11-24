import type { Capability } from "@route-sdk/core"

export interface RouteHandlerOptions {
  capabilities: Capability[]
  /** Path prefix for session-aware endpoints. Defaults to `/_route`. */
  basePath?: string
}

export type RouteHandler = (request: Request) => Promise<Response | undefined>

export const MANIFEST_PATH = "/.well-known/agent-capabilities.json"

/**
 * Fetch-standard handler. Returns `undefined` for requests it does not own,
 * so hosts (Nitro, Hono, Next route handlers) can fall through.
 *
 * Phase 1 endpoints (docs/design/001 §4, §13):
 * - GET  /.well-known/agent-capabilities.json
 * - GET  /_route/capabilities?q=
 * - POST /_route/act
 */
export function createRouteHandler(options: RouteHandlerOptions): RouteHandler {
  const basePath = options.basePath ?? "/_route"

  return async (request) => {
    const { pathname } = new URL(request.url)
    if (pathname !== MANIFEST_PATH && !pathname.startsWith(`${basePath}/`)) return undefined
    return Response.json({ error: "not_implemented" }, { status: 501 })
  }
}
