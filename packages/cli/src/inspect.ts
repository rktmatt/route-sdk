import { MANIFEST_PATH, type Capability, type DiscoverEntry, type Manifest, type Principal } from "@route-sdk/core"
import { createRouteHandler, DEFAULT_BASE_PATH } from "@route-sdk/server"
import { createMemoryStore } from "@route-sdk/store-memory"

export interface InspectOptions {
  /** Who asks. Defaults to an anonymous caller. `actor` is set from `actor`. */
  principal?: Omit<Principal, "actor">
  /** Defaults to `agent`. */
  actor?: "agent" | "user"
  /** Filter discovery by text, as `agent.discover(q)` does. */
  query?: string
}

export interface InspectResult {
  manifest: Manifest
  discovery: DiscoverEntry[]
}

const ORIGIN = "http://route-sdk.cli"

async function readJson<T>(response: Response | undefined, what: string): Promise<T> {
  if (!response) throw new Error(`No response for ${what}.`)
  if (!response.ok) throw new Error(`${what} answered ${response.status}: ${await response.text()}`)
  return (await response.json()) as T
}

/**
 * The manifest and discovery for a principal, through the real handler built in process: `permission` runs as it
 * does in the app. No context, no grants, and an empty memory store so workflows load (docs/design/010 §3).
 */
export async function inspect(
  capabilities: readonly Capability[],
  options: InspectOptions = {},
): Promise<InspectResult> {
  const principal = options.principal ?? { authenticated: false }
  const handler = createRouteHandler({
    capabilities: [...capabilities],
    context: () => ({ principal, ctx: undefined }),
    store: createMemoryStore(),
    // Grants don't change who may see what: without this, NODE_ENV=production refuses to build the handler.
    grants: false,
  })
  const headers = { "route-actor": options.actor ?? "agent" }
  const query = options.query ? `?q=${encodeURIComponent(options.query)}` : ""
  const manifest = await readJson<Manifest>(await handler(new Request(`${ORIGIN}${MANIFEST_PATH}`)), "the manifest")
  const { capabilities: discovery } = await readJson<{ capabilities: DiscoverEntry[] }>(
    await handler(new Request(`${ORIGIN}${DEFAULT_BASE_PATH}/capabilities${query}`, { headers })),
    "discovery",
  )
  return { manifest, discovery }
}

/** The same, from a running app at `origin`, as an anonymous caller. */
export async function inspectUrl(
  origin: string,
  options: Pick<InspectOptions, "actor" | "query"> = {},
): Promise<InspectResult> {
  const base = origin.replace(/\/+$/, "")
  const query = options.query ? `?q=${encodeURIComponent(options.query)}` : ""
  const manifest = await readJson<Manifest>(await fetch(`${base}${MANIFEST_PATH}`), "the manifest")
  const { capabilities: discovery } = await readJson<{ capabilities: DiscoverEntry[] }>(
    await fetch(`${base}${DEFAULT_BASE_PATH}/capabilities${query}`, {
      headers: { "route-actor": options.actor ?? "agent" },
    }),
    "discovery",
  )
  return { manifest, discovery }
}

/** The result as a table for a terminal. */
export function formatInspect({ manifest, discovery }: InspectResult): string {
  const byId = new Map(discovery.map((entry) => [entry.id, entry]))
  const rows = manifest.capabilities.map((entry) => {
    const found = byId.get(entry.id)
    const access = !found
      ? "hidden"
      : found.available
        ? (found.mode ?? "direct")
        : `unavailable (${found.reason ?? "?"})`
    const secrets = entry.secretFields.length ? ` secret: ${entry.secretFields.join(", ")}` : ""
    return `  ${entry.id}  ${entry.kind}, owner ${entry.owner} → ${access}${secrets}`
  })
  return [`${manifest.manifest}: ${manifest.capabilities.length} capabilities`, ...rows].join("\n")
}
