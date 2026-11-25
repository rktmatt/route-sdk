import "@ui-sdk/core/web.css"
import "@route-sdk-examples/account/style.css"
import { RouteSdkProvider } from "@route-sdk/react"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App.tsx"
import { navigate } from "./router.ts"

const root = document.getElementById("root")
if (!root) throw new Error("index.html needs a #root element.")

createRoot(root).render(
  <StrictMode>
    {/* exposeOnWindow: agents reach the bridge as window.routeSdk. Page surfaces open with the app's router. */}
    <RouteSdkProvider exposeOnWindow navigate={navigate}>
      <App />
    </RouteSdkProvider>
  </StrictMode>,
)
