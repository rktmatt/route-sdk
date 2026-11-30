import { createInspector, type InspectorHandler } from "@route-sdk/inspector"
import { defineEventHandler, sendWebResponse, toWebRequest, type EventHandler } from "h3"
import { useRuntimeConfig } from "#imports"
import options from "#route-sdk/options"
import store from "#route-sdk/store"
import { withBase } from "../paths.ts"

let inspector: InspectorHandler | undefined

// Mounted by the module under `nuxt dev` only (docs/design/009 §3), on `<basePath>/inspector` and below.
const handler: EventHandler = defineEventHandler(async (event) => {
  if (!store) {
    event.node.res.statusCode = 404
    return "Route SDK inspector: no execution store. Add server/route-store.ts to record workflows."
  }
  inspector ??= createInspector({
    store,
    path: withBase(useRuntimeConfig(event).app.baseURL, `${options.basePath}/inspector`),
  })
  // Under `nuxt dev` requests may come through the CLI's proxy or a socket with no address: the Host check still applies.
  const remoteAddress = event.node.req.socket.remoteAddress
  const response = await inspector(toWebRequest(event), remoteAddress ? { remoteAddress } : {})
  if (response) return sendWebResponse(event, response)
})

export default handler
