import { randomUUID } from "node:crypto"
import { defineEventHandler, getCookie, setCookie } from "h3"
import { SESSION_COOKIE } from "../utils/account-store"

declare module "h3" {
  interface H3EventContext {
    /** Demo only: the visitor's fake session, set before any route runs. */
    demoSession: string
  }
}

// Demo only: gives each browser its own fake account. A real app has a real session (nuxt-auth-utils, better-auth, …).
export default defineEventHandler((event) => {
  let session = getCookie(event, SESSION_COOKIE)
  if (!session) {
    session = randomUUID()
    setCookie(event, SESSION_COOKIE, session, {
      httpOnly: true,
      sameSite: "lax",
      secure: !import.meta.dev,
      path: "/",
      maxAge: 60 * 60 * 24,
    })
  }
  // Also on the event: the cookie only comes back on the next request, and this one needs the session too.
  event.context.demoSession = session
})
