import { createRouteHandler, MANIFEST_PATH, type RouteHandler } from "@route-sdk/server"
import { defineEventHandler, sendWebResponse, toWebRequest, type EventHandler } from "h3"
import { useRuntimeConfig } from "#imports"
import { capabilities } from "#route-sdk/capabilities"
import context from "#route-sdk/context"
import options from "#route-sdk/options"
import grants from "#route-sdk/grants"
import store from "#route-sdk/store"
import { withBase } from "../paths.ts"

let routeHandler: RouteHandler | undefined

// `app.baseURL` is runtime config (NUXT_APP_BASE_URL), so the handler is built on the first request.
function handlerFor(baseURL: string): RouteHandler {
  routeHandler ??= createRouteHandler({
    ...options,
    basePath: withBase(baseURL, options.basePath),
    manifestPath: withBase(baseURL, MANIFEST_PATH),
    capabilities,
    ...(context ? { context } : {}),
    ...(store ? { store } : {}),
    // A bare GrantStore, or the full grant options.
    ...(grants ? { grants: "grantContract" in grants ? { store: grants } : grants } : {}),
  })
  return routeHandler
}

// Mounted by the module on the manifest's path and on `<basePath>/**`, under `app.baseURL`.
const handler: EventHandler = defineEventHandler(async (event) => {
  const response = await handlerFor(useRuntimeConfig(event).app.baseURL)(toWebRequest(event))
  if (response) return sendWebResponse(event, response)
})

export default handler
