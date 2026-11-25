import "@ui-sdk/core/web.css"
import "@route-sdk-examples/account/style.css"
import { RouteSdkProvider } from "@route-sdk/next"
import Link from "next/link"
import type { ReactNode } from "react"
import { HandoffsProvider } from "@/components/handoffs"

export const metadata = { title: "Account · Next.js" }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {/* exposeOnWindow: agents reach the bridge as window.routeSdk. Page surfaces open with the App Router. */}
        <RouteSdkProvider exposeOnWindow>
          <HandoffsProvider>
            <div className="app">
              <header>
                <div>
                  <strong>Account</strong> <span className="muted">· Next.js + Route SDK</span>
                </div>
                <nav>
                  <Link href="/">Home</Link>
                  <Link href="/settings/profile">Profile</Link>
                  <Link href="/settings/notifications">Notifications</Link>
                  <Link href="/settings/security">Security</Link>
                </nav>
              </header>
              {children}
            </div>
          </HandoffsProvider>
        </RouteSdkProvider>
      </body>
    </html>
  )
}
