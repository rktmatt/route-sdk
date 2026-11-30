import { createRouteHandler, MANIFEST_PATH, type RouteHandler } from "@route-sdk/server"
import { defineEventHandler, sendWebResponse, toWebRequest, type EventHandler, type H3Event } from "h3"
import { useRuntimeConfig } from "#imports"
import { capabilities } from "#route-sdk/capabilities"
import context from "#route-sdk/context"
import options from "#route-sdk/options"
import grants from "#route-sdk/grants"
import store from "#route-sdk/store"
import bus from "#route-sdk/events"
import idempotency from "#route-sdk/idempotency"
import { withBase } from "../paths.ts"

const resolveContext = context
let routeHandler: RouteHandler | undefined
// The route handler sees a web Request; the context file gets the h3 event it came from.
const events = new WeakMap<Request, H3Event>()

// `app.baseURL` is runtime config (NUXT_APP_BASE_URL), so the handler is built on the first request.
function handlerFor(baseURL: string): RouteHandler {
  routeHandler ??= createRouteHandler({
    ...options,
    basePath: withBase(baseURL, options.basePath),
    manifestPath: withBase(baseURL, MANIFEST_PATH),
    capabilities,
    ...(resolveContext
      ? {
          context: (request: Request) => {
            const event = events.get(request)
            if (!event) throw new Error("Route SDK: a request reached the handler outside Nitro.")
            return resolveContext(event)
          },
        }
      : {}),
    ...(store ? { store } : {}),
    ...(bus ? { events: bus } : {}),
    ...(idempotency ? { idempotency: { store: idempotency } } : {}),
    // A bare GrantStore, the full grant options, or false to run without grants in production.
    ...(grants === false
      ? { grants }
      : grants
        ? { grants: "grantContract" in grants ? { store: grants } : grants }
        : {}),
  })
  return routeHandler
}

// Mounted by the module on the manifest's path and on `<basePath>/**`, under `app.baseURL`.
const handler: EventHandler = defineEventHandler(async (event) => {
  const request = toWebRequest(event)
  events.set(request, event)
  const response = await handlerFor(useRuntimeConfig(event).app.baseURL)(request)
  if (response) return sendWebResponse(event, response)
})

/**
 * Revoke every active grant of the user, such as after a password change: live queries and workflow streams under
 * them end at once. Returns the revoked ids. Auto-imported in the server.
 */
export function revokeRouteGrants(event: H3Event, userId: string): Promise<string[]> {
  return handlerFor(useRuntimeConfig(event).app.baseURL).revokeGrants(userId)
}

export default handler
