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
    tools: [],
  } as unknown as UiAgent
}

/** The actor of the nth call to the server, not counting manifest reads. */
export const actorOf = (fetch: FakeFetch, call: number): string | null =>
  new Headers(
    fetch.mock.calls.filter(([url]) => !String(url).endsWith("agent-capabilities.json"))[call]![1]!.headers,
  ).get("route-actor")

/** A live query's server stream the test writes to, answering every `/_route/live/` request. */
export function liveServer(): {
  fetch: FakeFetch
  /** The decoded inputs of each live request so far. */
  inputs: () => unknown[]
  push: (output: unknown) => void
} {
  const encoder = new TextEncoder()
  const controllers: ReadableStreamDefaultController<Uint8Array>[] = []
  const fetch: FakeFetch = vi.fn(async (url: RequestInfo | URL) => {
    if (!String(url).startsWith("/_route/live/")) return Response.json({ status: "ok", output: null })
    const body = new ReadableStream<Uint8Array>({ start: (c) => void controllers.push(c) })
    return new Response(body, { headers: { "content-type": "text/event-stream" } })
  })
  return {
    fetch,
    inputs: () =>
      fetch.mock.calls
        .filter(([url]) => String(url).includes("/live/"))
        .map(([, init]) => (JSON.parse(String(init?.body)) as { input: unknown }).input),
    push: (output) => {
      const message = encoder.encode(`event: result\ndata: ${JSON.stringify({ status: "ok", output })}\n\n`)
      for (const controller of controllers) {
        try {
          controller.enqueue(message)
        } catch {
          // A closed stream: its subscription ended.
        }
      }
    },
  }
}
