import { readSession, SESSION_COOKIE } from "@route-sdk-examples/account"
import { NextResponse, type NextRequest } from "next/server"

// Demo only: give each browser its own fake account. A real app has a real session.
export function proxy(request: NextRequest) {
  if (readSession(request.headers.get("cookie"))) return NextResponse.next()
  const session = crypto.randomUUID()
  const headers = new Headers(request.headers)
  headers.set("cookie", [request.headers.get("cookie"), `${SESSION_COOKIE}=${session}`].filter(Boolean).join("; "))
  const response = NextResponse.next({ request: { headers } })
  response.cookies.set(SESSION_COOKIE, session, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 86_400 })
  return response
}

export const config = { matcher: ["/((?!_next/|favicon.ico).*)"] }
