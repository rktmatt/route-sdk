import type { ResolvedContext, RouteHandlerOptions } from "@route-sdk/server"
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
    principal: { authenticated: true, userId: session ? `demo-${session.slice(0, 8)}` : "demo-anonymous" },
    ctx: { account: accountFor(session) },
  }
}

/** Options for any Route SDK server adapter. */
export const routeOptions: RouteHandlerOptions<DemoContext> = { capabilities, context: resolveContext }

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
