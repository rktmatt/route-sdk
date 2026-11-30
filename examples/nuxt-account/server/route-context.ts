import { accountFor, type DemoContext } from "./utils/account-store"

/**
 * Demo only: every visitor is signed in as their own fake user, from the session the demo middleware set.
 * A real app reads its own session here, e.g. `const { user } = await requireUserSession(event)` with nuxt-auth-utils.
 */
export default defineRouteContext<DemoContext>((event) => {
  const session = event.context.demoSession
  return {
    principal: {
      authenticated: true,
      userId: `demo-${session.slice(0, 8)}`,
      // Delegation grants are bound to it: a new session ends them.
      sessionId: session,
    },
    ctx: { account: accountFor(session) },
  }
})
