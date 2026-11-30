import { createRouteHandler, type RouteHandler, type RouteHandlerOptions } from "@route-sdk/server"

export type { ResolvedContext, RouteHandlerOptions } from "@route-sdk/server"

type RequestHandler = (request: Request) => Promise<Response>

export interface NextRouteHandlers {
  /** Export from the route files as `GET`. */
  GET: RequestHandler
  /** Export from the route files as `POST`. */
  POST: RequestHandler
  /** Export from the `_route` route file as `DELETE`: revoking a grant uses it (review 9.3). */
  DELETE: RequestHandler
  /**
   * For `proxy.ts` (`middleware.ts` before Next 16): answers Route SDK paths, and returns `undefined`
   * for every other request so Next carries on.
   */
  proxy: (request: Request) => Promise<Response | undefined>
  /** The underlying fetch handler. */
  handler: RouteHandler
}

const notFound = (): Response =>
  Response.json(
    { status: "error", error: { code: "not_found", message: "No Route SDK endpoint here." } },
    { status: 404, headers: { "cache-control": "no-store" } },
  )

/**
 * Route SDK endpoints for the App Router. Create them once (such as in `lib/route-sdk.ts`) and either
 * re-export `GET`/`POST` from two route files:
 *
 * - `app/.well-known/agent-capabilities.json/route.ts`
 * - `app/%5Froute/[...path]/route.ts`, with `DELETE` too (`%5F` is `_`: Next treats folders starting with `_` as
 *   private)
 *
 * or call `proxy` from `proxy.ts`, with a literal `matcher` (Next reads it statically):
 * `["/.well-known/agent-capabilities.json", "/_route/:path*"]`.
 */
export function createRouteHandlers<Context = unknown>(options: RouteHandlerOptions<Context>): NextRouteHandlers {
  const handler = createRouteHandler(options)
  const handle: RequestHandler = async (request) => (await handler(request)) ?? notFound()
  return {
    GET: handle,
    POST: handle,
    DELETE: handle,
    handler,
    async proxy(request) {
      if (!handler.matches(new URL(request.url).pathname)) return undefined
      return handler(request)
    },
  }
}
