/** What the server tells its subscribers. Never carries input. */
export type ServerEvent =
  | { type: "action.completed"; capability: string; userId?: string }
  /** The person revoked a grant: streams held under it end at once. */
  | { type: "grant.revoked"; grantId: string; userId: string }

/**
 * Carries server events to live subscribers. The default works within one process. With several instances,
 * pass one backed by shared infrastructure (Redis pub/sub, Postgres LISTEN/NOTIFY, …).
 */
export interface EventBus {
  publish(event: ServerEvent): void
  subscribe(listener: (event: ServerEvent) => void): () => void
}

export function createMemoryEventBus(): EventBus {
  const listeners = new Set<(event: ServerEvent) => void>()
  return {
    publish(event) {
      for (const listener of listeners) {
        try {
          listener(event)
        } catch (error) {
          console.error("Route SDK: an event listener threw.", error)
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
