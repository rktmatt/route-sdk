import type { AgentComponent } from "@ui-sdk/core/agent"
import { vi, type Mock } from "vitest"
import type { UiAgent } from "../src/index.ts"

export function fakeUi(components: () => AgentComponent[]): UiAgent {
  return {
    snapshot: components,
    act: vi.fn(async () => ({ ok: true, steps: [], appeared: [], values: {} })),
    query: vi.fn(async () => []),
    subscribe: vi.fn(() => () => {}),
    tools: [],
  }
}

export function fakeFetch(
  routes: Record<string, (init?: RequestInit) => unknown>,
): Mock<(url: RequestInfo | URL, init?: RequestInit) => Promise<Response>> {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const handler = routes[String(url)]
    if (!handler) return new Response("not found", { status: 404 })
    const body = handler(init)
    return Response.json(body, { status: (body as { status?: string }).status === "handoff" ? 202 : 200 })
  })
}
