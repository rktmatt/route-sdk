import type { Manifest } from "@route-sdk/core"
import type { RouteEvent } from "./index.ts"

/** The query key for a capability's query, so a cache can find it again: `["route", id, input]`. */
export function routeQueryKey(capability: string, input?: unknown): readonly unknown[] {
  return input === undefined ? ["route", capability] : ["route", capability, input]
}

/**
 * Call `invalidate` with each query id whose `invalidatedBy` lists an action that just completed on this page, by
 * the person or an agent, or in a handoff finished in any tab. Returns a function that stops.
 *
 * ```ts
 * // TanStack Query
 * invalidateOnAction(runtime, (id) => queryClient.invalidateQueries({ queryKey: routeQueryKey(id) }))
 * // SWR
 * invalidateOnAction(runtime, (id) => mutate((key) => Array.isArray(key) && key[0] === "route" && key[1] === id))
 * ```
 */
export function invalidateOnAction(
  runtime: { manifest(): Promise<Manifest>; agent: { onEvent(listener: (event: RouteEvent) => void): () => void } },
  invalidate: (query: string) => unknown,
): () => void {
  return runtime.agent.onEvent((event) => {
    if (event.type !== "action.completed" && event.type !== "handoff.completed") return
    void runtime.manifest().then(
      ({ capabilities }) => {
        for (const entry of capabilities) {
          if (entry.kind === "query" && entry.invalidatedBy?.includes(event.capability)) void invalidate(entry.id)
        }
      },
      () => undefined, // Without the manifest there is nothing to match against.
    )
  })
}
