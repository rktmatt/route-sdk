import { createRouteHandler } from "@route-sdk/server"
import { defineEventHandler, sendWebResponse, toWebRequest, type EventHandler } from "h3"
import { capabilities } from "#route-sdk/capabilities"
import context from "#route-sdk/context"
import options from "#route-sdk/options"
import grants from "#route-sdk/grants"
import store from "#route-sdk/store"

const routeHandler = createRouteHandler({
  ...options,
  capabilities,
  ...(context ? { context } : {}),
  ...(store ? { store } : {}),
  // A bare GrantStore, or the full grant options.
  ...(grants ? { grants: "grantContract" in grants ? { store: grants } : grants } : {}),
})

const handler: EventHandler = defineEventHandler(async (event) => {
  // Cheap path check first: avoid building a web Request for every page view.
  if (!routeHandler.matches(event.path.split("?")[0] ?? "/")) return
  const response = await routeHandler(toWebRequest(event))
  if (response) return sendWebResponse(event, response)
})

export default handler
