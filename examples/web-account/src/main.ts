import "@ui-sdk/core/web.css"
import "@route-sdk-examples/account/style.css"
import "@ui-sdk/web/button"
import "@ui-sdk/web/field"
import "@ui-sdk/web/input"
import "@ui-sdk/web/password-input"
import "@ui-sdk/web/segmented-control"
import "@ui-sdk/web/switch"
import { createRouteSdk, defineRouteSurface, onRouteEvent } from "@route-sdk/web"
import { setUpNotifications } from "./notifications.ts"
import { setUpPassword } from "./password.ts"
import { setUpProfile } from "./profile.ts"
import { navigate, startRouter } from "./router.ts"

// exposeOnWindow: agents reach the bridge as window.routeSdk. Page surfaces open with the router below.
// The Vite plugin already adds the manifest <link> to index.html.
createRouteSdk({ exposeOnWindow: true, navigate, manifestLink: false })
defineRouteSurface()
startRouter()

// A handed-off surface gets the user's attention until they complete it.
onRouteEvent((event) => {
  const surface = (capability: string) =>
    document.querySelector<HTMLElement>(`route-surface[capability="${CSS.escape(capability)}"] .surface`)
  if (event.type === "handoff.requested") surface(event.capability)?.classList.add("handoff")
  if (event.type === "action.completed" && event.actor === "user")
    surface(event.capability)?.classList.remove("handoff")
})

setUpProfile()
setUpNotifications()
setUpPassword()
