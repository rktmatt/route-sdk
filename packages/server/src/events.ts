import type { EventBus, ServerEvent } from "@route-sdk/core"

export type { EventBus, ServerEvent } from "@route-sdk/core"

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
