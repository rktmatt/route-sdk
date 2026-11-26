import type { ResolvedContext } from "@route-sdk/server"
import { accountFor, SESSION_COOKIE, type DemoContext } from "./utils/account-store"

/**
 * Demo only: every visitor is signed in as their own fake user, keyed by a session cookie.
 * A real app reads its session here (nuxt-auth-utils, better-auth, …).
 */
export default function resolveContext(request: Request): ResolvedContext<DemoContext> {
  const session = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([name]) => name === SESSION_COOKIE)?.[1]
  return {
    principal: {
      authenticated: true,
      userId: session ? `demo-${session.slice(0, 8)}` : "demo-anonymous",
      // Delegation grants are bound to it: a new session ends them.
      ...(session ? { sessionId: session } : {}),
    },
    ctx: { account: accountFor(session) },
  }
}
