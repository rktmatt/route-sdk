import type { ResolvedContext } from "@route-sdk/server"

/**
 * Demo only: every visitor is signed in as the same fake user.
 * A real app reads its session cookie here (nuxt-auth-utils, better-auth, …).
 */
export default function resolveContext(_request: Request): ResolvedContext {
  return { principal: { authenticated: true, userId: "demo-user" }, ctx: {} }
}
