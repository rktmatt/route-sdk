import { routeOptions } from "@route-sdk-examples/account"
import { createRouteHandlers } from "@route-sdk/next/server"

// One handler for the app: route files re-export GET and POST from it.
export const routeSdk = createRouteHandlers(routeOptions)
