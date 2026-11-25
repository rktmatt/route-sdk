import "@ui-sdk/core/web.css"
import "@route-sdk-examples/account/style.css"
import { RouteSdkProvider } from "@route-sdk/solid"
import { render } from "@solidjs/web"
import { App } from "./App.tsx"
import { navigate } from "./router.ts"

const root = document.getElementById("root")
if (!root) throw new Error("index.html needs a #root element.")

render(
  () => (
    // exposeOnWindow: agents reach the bridge as window.routeSdk. Page surfaces open with the app's router.
    <RouteSdkProvider exposeOnWindow navigate={navigate}>
      <App />
    </RouteSdkProvider>
  ),
  root,
)
