import type { UiAgent } from "@route-sdk/client"
import { vi, type Mock } from "vitest"

export const manifest: {
  manifest: string
  capabilities: { id: string; kind: string; secretFields: string[]; surfaces: { id: string; kind: string }[] }[]
} = {
  manifest: "route-sdk/1",
  capabilities: [
    {
      id: "account.change-password",
      kind: "action",
      secretFields: ["currentPassword"],
      surfaces: [{ id: "security.password", kind: "embedded" }],
    },
  ],
}

/** Answers like the Route SDK server: actions by agents hand off, everything else succeeds. */
export type FakeFetch = Mock<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>>

export function fakeFetch(): FakeFetch {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === "/.well-known/agent-capabilities.json") return Response.json(manifest)
    const actor = new Headers(init?.headers).get("route-actor")
    if (actor === "agent")
      return Response.json(
        {
          status: "handoff",
          capability: JSON.parse(String(init?.body)).capability,
          reason: "user-owned",
          surfaces: manifest.capabilities[0]!.surfaces,
        },
        { status: 202 },
      )
    return Response.json({ status: "ok", output: { saved: true } })
  })
}

export function fakeUi(): UiAgent {
  return {
    snapshot: () => [],
    act: vi.fn(async () => ({ ok: true, steps: [], appeared: [], values: {} })),
    query: vi.fn(async () => []),
    subscribe: vi.fn(() => () => {}),
  } as unknown as UiAgent
}

export const actorOf = (fetch: FakeFetch, call: number): string | null =>
  new Headers(fetch.mock.calls[call]![1]!.headers).get("route-actor")
