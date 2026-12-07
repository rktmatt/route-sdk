import {
  assertGrantStoreContract,
  authorize,
  GRANT_CAPABILITY,
  GRANT_HEADER,
  GRANT_TOKEN_PREFIX,
  isGrantActive,
  isScope,
  scopeMatches,
  TICKET_HEADER,
  type ActResponse,
  type Capability,
  type Grant,
  type GrantStore,
  type GrantView,
  type Principal,
  type StoredGrant,
} from "@route-sdk/core"

const HOUR = 60 * 60 * 1000

export interface GrantOptions {
  store: GrantStore
  /** Lifetime of a grant when the agent asks for none. Defaults to 8 hours. */
  defaultTtlMs?: number
  /** The longest a person may approve. Defaults to 30 days. */
  maxTtlMs?: number
  /** Clock, for tests. Defaults to the system clock. */
  now?: () => Date
  /**
   * Turns on user-bound grants (`binding: "user"`), for agents outside the page that hold no cookie, such as over
   * MCP (docs/design/011). Returns the principal a call with that grant runs as, or null to refuse it, for example
   * when the user was deleted. Without it, only session-bound grants exist.
   */
  principal?: (
    grant: Grant,
  ) => Omit<Principal, "actor" | "grant"> | null | Promise<Omit<Principal, "actor" | "grant"> | null>
}

export type Refusal = [number, ActResponse]

const refuse = (status: number, code: string, message: string, extra?: object): Refusal => [
  status,
  { status: "error", error: { code, message, ...extra } },
]

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("")

async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

/** A grant without its token's hash, for app code. */
function grantOnly(stored: StoredGrant): Grant {
  const { tokenHash: _, ...grant } = stored
  return grant
}

const TICKET_TTL_MS = 2 * 60 * 1000

export interface GrantGate {
  /** The expiries the app allows. */
  ttl: { defaultTtlMs: number; maxTtlMs: number }
  /** An agent's call: the principal with its grant, or the refusal. Without `capability`, any valid grant will do. */
  admitAgent(request: Request, principal: Principal, capability?: string): Promise<{ principal: Principal } | Refusal>
  /**
   * For discovery: the scopes of the request's grant, or none, and the principal to evaluate as (a user-bound
   * grant's own). Never refuses.
   */
  scopesOf(request: Request, principal: Principal): Promise<{ scopes: string[]; principal: Principal }>
  /** Whether one of the user's grants is still active. */
  isActive(userId: string, grantId: string): Promise<boolean>
  /** Whether a person's call needs a ticket: the same call by an agent would not run directly. */
  needsTicket(capability: Capability, principal: Principal): Promise<boolean>
  /** Use up the request's ticket for `capability`, or refuse. */
  takeTicket(request: Request, principal: Principal, capability: string): Promise<Refusal | undefined>
  issueTicket(principal: Principal, body: unknown): Promise<[number, unknown]>
  mint(request: Request, principal: Principal, body: unknown): Promise<[number, unknown]>
  list(principal: Principal): Promise<[number, unknown]>
  revoke(principal: Principal, id: string): Promise<[number, unknown]>
  /** Revoke every active grant of the user. Returns their ids. */
  revokeAll(userId: string): Promise<string[]>
}

/** Grant and ticket checks for one handler (docs/design/008). */
export function createGrantGate(options: GrantOptions, capabilities: Map<string, Capability>): GrantGate {
  assertGrantStoreContract(options.store)
  const store = options.store
  const now = options.now ?? (() => new Date())
  const maxTtlMs = options.maxTtlMs ?? 30 * 24 * HOUR
  const defaultTtlMs = Math.min(options.defaultTtlMs ?? 8 * HOUR, maxTtlMs)
  const ttl = { defaultTtlMs, maxTtlMs }

  /**
   * The request's grant, if it holds a usable one, with the principal it runs as. A session-bound grant runs as the
   * request's principal, which must be its session; a user-bound one as the principal the app gives for it.
   */
  async function grantOf(
    request: Request,
    principal: Principal,
  ): Promise<{ grant: StoredGrant; principal: Principal } | "missing" | "invalid"> {
    const token = request.headers.get(GRANT_HEADER)
    if (!token) return "missing"
    const grant = await store.grantByToken(await sha256(token))
    if (!grant || !isGrantActive(grant, now())) return "invalid"
    if (grant.binding === "user") {
      if (!options.principal) return "invalid"
      const resolved = await options.principal(grantOnly(grant))
      if (!resolved?.authenticated || resolved.userId !== grant.userId) return "invalid"
      return { grant, principal: { ...resolved, actor: principal.actor } }
    }
    if (
      !principal.userId ||
      !principal.sessionId ||
      grant.userId !== principal.userId ||
      grant.sessionId !== principal.sessionId
    ) {
      return "invalid"
    }
    return { grant, principal }
  }

  /**
   * An agent's call: the principal with its grant, or the refusal. Without `capability`, any valid grant will do,
   * such as for the workflow stream.
   */
  async function admitAgent(
    request: Request,
    principal: Principal,
    capability?: string,
  ): Promise<{ principal: Principal } | Refusal> {
    const grant = await grantOf(request, principal)
    if (grant === "missing") {
      return refuse(401, "grant_required", "Ask the person for a delegation grant first.", { grant: ttl })
    }
    if (grant === "invalid") {
      return refuse(401, "grant_invalid", "This grant is unknown, expired or revoked.", { grant: ttl })
    }
    if (capability !== undefined && !scopeMatches(grant.grant.scopes, capability)) {
      return refuse(403, "grant_scope", `The grant doesn't cover "${capability}".`)
    }
    const { id, agent, scopes } = grant.grant
    return { principal: { ...grant.principal, grant: { id, agent: agent.name, scopes: [...scopes] } } }
  }

  /** For discovery: whether the request's grant covers each capability. Never refuses. */
  async function scopesOf(request: Request, principal: Principal): Promise<{ scopes: string[]; principal: Principal }> {
    const grant = await grantOf(request, principal)
    return typeof grant === "string"
      ? { scopes: [], principal }
      : { scopes: grant.grant.scopes, principal: grant.principal }
  }

  /** Whether a person's call needs a ticket: the same call by an agent would not run directly. */
  async function needsTicket(capability: Capability, principal: Principal): Promise<boolean> {
    const { grant: _, ...rest } = principal
    return (await authorize(capability, { ...rest, actor: "agent" })).type !== "execute"
  }

  /** Use up the request's ticket for `capability`, or refuse. */
  async function takeTicket(request: Request, principal: Principal, capability: string): Promise<Refusal | undefined> {
    const ticket = request.headers.get(TICKET_HEADER)
    const missing = refuse(403, "ticket_required", `A person's call to "${capability}" needs a ticket.`)
    if (!ticket || !principal.sessionId) return missing
    const taken = await store.takeTicket(await sha256(ticket), now().toISOString())
    if (!taken || taken.sessionId !== principal.sessionId || taken.capability !== capability) return missing
    return undefined
  }

  async function issueTicket(principal: Principal, body: unknown): Promise<[number, unknown]> {
    const capability = (body as { capability?: unknown } | null)?.capability
    if (typeof capability !== "string") return refuse(400, "invalid_request", 'Expected { "capability": string }.')
    const target = capabilities.get(capability)
    if (capability !== GRANT_CAPABILITY && (!target || target.owner === "system")) {
      return refuse(404, "unknown_capability", `No capability named "${capability}".`)
    }
    if (!principal.sessionId) return refuse(400, "no_session", "Tickets need a session.")
    const ticket = randomToken()
    const expiresAt = new Date(now().getTime() + TICKET_TTL_MS).toISOString()
    await store.createTicket({ hash: await sha256(ticket), sessionId: principal.sessionId, capability, expiresAt })
    return [201, { ticket, expiresAt }]
  }

  const view = (grant: StoredGrant, principal: Principal): GrantView => ({
    id: grant.id,
    agent: { ...grant.agent },
    scopes: [...grant.scopes],
    createdAt: grant.createdAt,
    expiresAt: grant.expiresAt,
    current: grant.binding !== "user" && grant.sessionId === principal.sessionId,
    binding: grant.binding ?? "session",
  })

  async function mint(request: Request, principal: Principal, body: unknown): Promise<[number, unknown]> {
    if (!principal.userId) return refuse(401, "unauthenticated", "Sign in to approve an agent.")
    if (!principal.sessionId)
      return refuse(400, "no_session", "Grants are bound to a session: return principal.sessionId from context.")
    const refused = await takeTicket(request, principal, GRANT_CAPABILITY)
    if (refused) return refused

    const { agent, scopes, ttlMs, binding } = (body ?? {}) as {
      agent?: { name?: unknown }
      scopes?: unknown
      ttlMs?: unknown
      binding?: unknown
    }
    if (binding !== undefined && binding !== "session" && binding !== "user") {
      return refuse(400, "invalid_request", 'binding must be "session" or "user".')
    }
    if (binding === "user" && !options.principal) {
      return refuse(400, "binding_unavailable", "User-bound grants are off: set grants.principal on the server.")
    }
    const name = agent?.name
    if (typeof name !== "string" || !name.trim() || name.length > 80) {
      return refuse(400, "invalid_request", "agent.name must be 1 to 80 characters.")
    }
    if (!Array.isArray(scopes) || !scopes.length || scopes.length > 50) {
      return refuse(400, "invalid_scopes", "scopes must list 1 to 50 capability ids or globs.")
    }
    const callable = [...capabilities.values()].filter((c) => c.owner !== "system").map((c) => c.id)
    for (const scope of scopes) {
      if (typeof scope !== "string" || !isScope(scope)) {
        return refuse(
          400,
          "invalid_scopes",
          `"${String(scope)}" is not a capability id, a glob like "account.*", or "*".`,
        )
      }
      if (!callable.some((id) => scopeMatches([scope], id))) {
        return refuse(400, "invalid_scopes", `"${scope}" matches no capability.`)
      }
    }
    if (ttlMs !== undefined && (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs <= 0)) {
      return refuse(400, "invalid_request", "ttlMs must be a positive number of milliseconds.")
    }

    const token = `${GRANT_TOKEN_PREFIX}${randomToken()}`
    const createdAt = now()
    const grant: StoredGrant = {
      id: `grant_${crypto.randomUUID()}`,
      userId: principal.userId,
      sessionId: principal.sessionId,
      ...(binding === "user" ? { binding: "user" } : {}),
      agent: { name: name.trim() },
      // `*` becomes the capabilities there are now: the person approves what exists, and the grant can't grow
      // to cover capabilities added later (review log 1.8).
      scopes: (scopes as string[]).includes("*") ? callable.toSorted() : [...new Set(scopes as string[])],
      createdAt: createdAt.toISOString(),
      expiresAt: new Date(createdAt.getTime() + Math.min(ttlMs ?? defaultTtlMs, maxTtlMs)).toISOString(),
      tokenHash: await sha256(token),
    }
    await store.createGrant(grant)
    return [201, { token, grant: view(grant, principal) }]
  }

  async function list(principal: Principal): Promise<[number, unknown]> {
    if (!principal.userId) return refuse(401, "unauthenticated", "Sign in to list your grants.")
    const grants = await store.activeGrants(principal.userId, now().toISOString())
    return [200, { grants: grants.map((grant) => view(grant, principal)) }]
  }

  async function revoke(principal: Principal, id: string): Promise<[number, unknown]> {
    if (!principal.userId) return refuse(401, "unauthenticated", "Sign in to revoke a grant.")
    const revoked = await store.revokeGrant(id, principal.userId, now().toISOString())
    return revoked ? [200, { revoked: true }] : refuse(404, "unknown_grant", "No such grant.")
  }

  /** Whether one of the user's grants is still active: not revoked, not expired. */
  async function isActive(userId: string, grantId: string): Promise<boolean> {
    return (await store.activeGrants(userId, now().toISOString())).some((grant) => grant.id === grantId)
  }

  const revokeAll = (userId: string) => store.revokeAll(userId, now().toISOString())

  return { ttl, admitAgent, scopesOf, needsTicket, takeTicket, issueTicket, mint, list, revoke, revokeAll, isActive }
}
