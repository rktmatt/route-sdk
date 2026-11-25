import { vi } from "vitest"

export interface Call {
  path: string
  actor: string | null
  body: { capability: string; input?: unknown }
}

/** A stand-in for the Route SDK server: `respond` answers each call, every call is recorded. */
export function fakeServer(
  respond: (call: Call) => unknown,
  manifest: unknown = { manifest: "route-sdk/2", capabilities: [] },
) {
  const calls: Call[] = []
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url)
    if (path === "/.well-known/agent-capabilities.json") return Response.json(manifest)
    const call = { path, actor: new Headers(init?.headers).get("route-actor"), body: JSON.parse(String(init?.body)) }
    calls.push(call)
    return Response.json(respond(call))
  })
  return { fetch, calls }
}
