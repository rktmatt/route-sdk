import type { ResolvedContext, RouteHandlerOptions } from "@route-sdk/server"
import { createMemoryGrantStore } from "@route-sdk/store-memory"
import { capabilities } from "./capabilities.ts"
import { accountFor, type DemoContext } from "./store.ts"

export * from "./capabilities.ts"
export type { Account, DemoContext, Notifications, Profile } from "./store.ts"

export const SESSION_COOKIE = "demo_session"

export function readSession(cookieHeader: string | null | undefined): string | undefined {
  return cookieHeader
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([name]) => name === SESSION_COOKIE)?.[1]
}

/** `Set-Cookie` value for a new demo session. Demo only: a real app has a real session. */
export function newSessionCookie(secure = false): { session: string; cookie: string } {
  const session = crypto.randomUUID()
  return {
    session,
    cookie: `${SESSION_COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${secure ? "; Secure" : ""}`,
  }
}

/**
 * Demo only: every visitor is signed in as their own fake user, keyed by a session cookie.
 * A real app reads its session here.
 */
export function resolveContext(request: Request): ResolvedContext<DemoContext> {
  const session = readSession(request.headers.get("cookie"))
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

/**
 * Options for any Route SDK server adapter. Delegation grants are on: the agent asks once, the person approves which
 * capabilities and for how long, and a forged `Route-Actor: user` header can't skip a handoff. Demo only: grants live
 * in memory. A real app uses `createPostgresGrantStore` from `@route-sdk/store-sql`.
 */
export const routeOptions: RouteHandlerOptions<DemoContext> = {
  capabilities,
  context: resolveContext,
  grants: { store: createMemoryGrantStore(), defaultTtlMs: 60 * 60 * 1000 },
}

export const timezones: { value: string; label: string }[] = [
  { value: "Europe/Paris", label: "Paris" },
  { value: "Europe/London", label: "London" },
  { value: "America/New_York", label: "New York" },
  { value: "Asia/Tokyo", label: "Tokyo" },
]

export const digests = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "never", label: "Never" },
] as const
