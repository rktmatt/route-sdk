import { newSessionCookie, readSession, routeOptions, SESSION_COOKIE } from "@route-sdk-examples/account"
import { createRouteHandle } from "@route-sdk/svelte/kit"
import { sequence, type Handle } from "@sveltejs/kit/hooks"

// Demo only: give each browser its own fake account. A real app has a real session.
const demoSession: Handle = async ({ event, resolve }) => {
  if (readSession(event.request.headers.get("cookie"))) return resolve(event)
  const { session, cookie } = newSessionCookie()
  event.request.headers.set("cookie", `${SESSION_COOKIE}=${session}`)
  const response = await resolve(event)
  response.headers.append("set-cookie", cookie)
  return response
}

// Answers the manifest and /_route/* requests, and adds the manifest link to every page.
export const handle = sequence(demoSession, createRouteHandle(routeOptions))
