import type { ExecutionEventType, ProjectedEvent } from "@route-sdk/core"
import { expect } from "vitest"

/** What the matchers read: events, a promise of them (`store.read`), or a store's async iterable. */
export type EventSource = readonly ProjectedEvent[] | Promise<readonly ProjectedEvent[]> | AsyncIterable<ProjectedEvent>

async function eventsOf(source: unknown): Promise<ProjectedEvent[]> {
  const value = await source
  if (Array.isArray(value)) return value as ProjectedEvent[]
  if (value && typeof value === "object" && Symbol.asyncIterator in value) {
    const events: ProjectedEvent[] = []
    for await (const event of value as AsyncIterable<ProjectedEvent>) events.push(event)
    return events
  }
  throw new TypeError("Expected projected events: store.read(…), an array of events, or an async iterable.")
}

/**
 * Where `value` appears in `node`, as a path. A string is found inside any string or key that contains it, so a secret
 * pasted into a message or a key still counts. Any other value is compared deeply.
 */
function find(node: unknown, value: unknown, equals: (a: unknown, b: unknown) => boolean, path: string): string[] {
  if (typeof value === "string" ? typeof node === "string" && node.includes(value) : equals(node, value)) return [path]
  if (!node || typeof node !== "object") return []
  const found: string[] = []
  for (const [key, child] of Object.entries(node)) {
    const at = Array.isArray(node) ? `${path}[${key}]` : `${path}.${key}`
    if (typeof value === "string" && !Array.isArray(node) && key.includes(value)) found.push(`${at} (key)`)
    found.push(...find(child, value, equals, at))
  }
  return found
}

const describeEvent = (event: ProjectedEvent) =>
  `#${event.seq} ${event.type}${event.capability ? ` ${event.capability}` : ""} by ${event.actor.kind}`

/** Add `toContainValue` and `toContainEvent` to vitest's `expect`. Importing `@route-sdk/test` does it. */
export function installMatchers(): void {
  expect.extend({
    async toContainValue(received: unknown, value: unknown) {
      const events = await eventsOf(received)
      const found = events.flatMap((event, index) =>
        event.data ? find(event.data, value, (a, b) => this.equals(a, b), `events[${index}].data`) : [],
      )
      const shown = this.utils.printExpected(value)
      return {
        pass: found.length > 0,
        message: () =>
          found.length
            ? `expected the events not to contain ${shown}, found at:\n${found.map((at) => `  ${at}`).join("\n")}`
            : `expected the events to contain ${shown}; they don't (${events.length} events)`,
      }
    },

    async toContainEvent(received: unknown, expected: ExecutionEventType | Partial<ProjectedEvent>) {
      const events = await eventsOf(received)
      const pattern = typeof expected === "string" ? { type: expected } : expected
      const matched = events.filter((event) => this.equals(event, expect.objectContaining(pattern)))
      const shown = this.utils.printExpected(pattern)
      const list = events.map((event) => `  ${describeEvent(event)}`).join("\n") || "  (none)"
      return {
        pass: matched.length > 0,
        message: () =>
          matched.length
            ? `expected no event matching ${shown}, found ${matched.map(describeEvent).join(", ")}`
            : `expected an event matching ${shown}, got:\n${list}`,
      }
    },
  })
}

declare module "vitest" {
  // Same type parameters as vitest 5's declaration, so the two merge.
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> {
    /**
     * Some event's `data` holds `value`: a string anywhere inside a string or a key, any other value deeply equal. Use with
     * `not` to prove a secret never reached a projection: `await expect(store.read(id)).not.toContainValue(password)`.
     */
    toContainValue(value: unknown): Promise<void>
    /** Some event has this type, or matches these fields (`expect.objectContaining`). */
    toContainEvent(expected: ExecutionEventType | Partial<ProjectedEvent>): Promise<void>
  }
}
