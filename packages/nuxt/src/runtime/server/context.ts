import type { ResolvedContext } from "@route-sdk/server"
import type { H3Event } from "h3"

/** What `server/route-context.ts` default-exports. */
export type RouteContext<Context = unknown> = (
  event: H3Event,
) => ResolvedContext<Context> | Promise<ResolvedContext<Context>>

/**
 * Types `server/route-context.ts`. It gets the h3 event, so it reads the session the way the rest of the server does
 * (`requireUserSession(event)`, `event.context.user`, …). Auto-imported in the server.
 *
 * ```ts
 * export default defineRouteContext(async (event) => {
 *   const { user } = await getUserSession(event)
 *   return { principal: { authenticated: !!user, userId: user?.id }, ctx: { user } }
 * })
 * ```
 */
export function defineRouteContext<Context>(resolve: RouteContext<Context>): RouteContext<Context> {
  return resolve
}
