import { createRouteHandler, type ResolvedContext, type RouteHandlerOptions } from "@route-sdk/server"
import type { Context as HonoContext, MiddlewareHandler } from "hono"

export type { ResolvedContext, RouteHandlerOptions } from "@route-sdk/server"

export interface RouteMiddlewareOptions<Context = unknown> extends Omit<RouteHandlerOptions<Context>, "context"> {
  /**
   * Resolve the signed-in principal. It gets Hono's context, so it can read what earlier middleware set
   * (`c.get("user")`), as well as the request (`c.req.raw`). Defaults to anonymous.
   */
  context?: (c: HonoContext) => ResolvedContext<Context> | Promise<ResolvedContext<Context>>
}

/**
 * Hono middleware that answers Route SDK requests (the manifest and everything under `basePath`) and passes the
 * rest on. Mount it before your own routes:
 *
 * ```ts
 * app.use(createRouteMiddleware({ capabilities, context: (c) => ({ principal: principalOf(c), ctx: {} }) }))
 * ```
 */
export function createRouteMiddleware<Context = unknown>(options: RouteMiddlewareOptions<Context>): MiddlewareHandler {
  const { context, ...handlerOptions } = options
  // The handler sees the raw Request: find the Hono context it belongs to.
  const contexts = new WeakMap<Request, HonoContext>()
  const handler = createRouteHandler<Context>({
    ...handlerOptions,
    ...(context
      ? {
          context: (request: Request) => {
            const c = contexts.get(request)
            if (!c) throw new Error("Route SDK: a request reached the handler outside the Hono middleware.")
            return context(c)
          },
        }
      : {}),
  })
  return async (c, next) => {
    if (handler.matches(c.req.path)) {
      contexts.set(c.req.raw, c)
      const response = await handler(c.req.raw)
      if (response) return response
    }
    await next()
    return undefined
  }
}
