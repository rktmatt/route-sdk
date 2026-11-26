import { createInspector } from "@route-sdk/inspector"
import { defineEventHandler, sendWebResponse, toWebRequest, type EventHandler } from "h3"
import options from "#route-sdk/options"
import store from "#route-sdk/store"

// Mounted by the module under `nuxt dev` only (docs/design/009 §3).
const inspector = store ? createInspector({ store, path: `${options.basePath}/inspector` }) : undefined
const path = `${options.basePath}/inspector`

const handler: EventHandler = defineEventHandler(async (event) => {
  const pathname = event.path.split("?")[0] ?? "/"
  if (pathname !== path && !pathname.startsWith(`${path}/`)) return
  if (!inspector) {
    event.node.res.statusCode = 404
    return "Route SDK inspector: no execution store. Add server/route-store.ts to record workflows."
  }
  // Under `nuxt dev` requests may come through the CLI's proxy or a socket with no address: the Host check still applies.
  const remoteAddress = event.node.req.socket.remoteAddress
  const response = await inspector(toWebRequest(event), remoteAddress ? { remoteAddress } : {})
  if (response) return sendWebResponse(event, response)
})

export default handler
