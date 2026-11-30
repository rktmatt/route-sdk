import type { EventBus, ServerEvent } from "@route-sdk/core"
import type { Sql } from "postgres"

export interface PostgresEventBusOptions {
  /** Prefix of the `NOTIFY` channel, `<prefix>bus`. Defaults to `route_sdk_`. */
  prefix?: string
}

export interface PostgresEventBus extends EventBus {
  /** Stop listening. Doesn't end `sql`: the app owns it. */
  close(): Promise<void>
}

/**
 * An `EventBus` over Postgres `LISTEN`/`NOTIFY`, for several server instances: an action completed on one refreshes
 * live queries on all of them, and a revoked grant ends its streams everywhere. Events published here reach this
 * instance's listeners at once, and the others' through Postgres.
 *
 * ```ts
 * createRouteHandler({ capabilities, events: createPostgresEventBus(sql) })
 * ```
 */
export function createPostgresEventBus(sql: Sql, options: PostgresEventBusOptions = {}): PostgresEventBus {
  // Not `<prefix>events`: that is the execution store's channel, whose payloads are workflow ids.
  const channel = `${options.prefix ?? "route_sdk_"}bus`
  // Each instance hears its own notifications too: they carry its id, so it skips them.
  const instance = crypto.randomUUID()
  const listeners = new Set<(event: ServerEvent) => void>()
  let listening: ReturnType<Sql["listen"]> | undefined
  let closed = false

  const deliver = (event: ServerEvent) => {
    for (const listener of listeners) {
      try {
        listener(event)
      } catch (error) {
        console.error("Route SDK: an event listener threw.", error)
      }
    }
  }

  const listen = () => {
    if (listening || closed) return
    const request = sql.listen(channel, (payload) => {
      let message: { from?: unknown; event?: ServerEvent }
      try {
        message = JSON.parse(payload) as typeof message
      } catch {
        return
      }
      if (message.from !== instance && message.event) deliver(message.event)
    })
    listening = request
    request.catch((error: unknown) => {
      if (listening === request) listening = undefined
      if (!closed)
        console.error("Route SDK store-sql: the event bus could not listen. Retrying on the next subscriber.", error)
    })
  }

  return {
    publish(event) {
      deliver(event)
      if (closed) return
      sql`select pg_notify(${channel}, ${JSON.stringify({ from: instance, event })})`.catch((error: unknown) => {
        console.error("Route SDK store-sql: could not publish an event to other instances.", error)
      })
    },
    subscribe(listener) {
      listeners.add(listener)
      listen()
      return () => {
        listeners.delete(listener)
      }
    },
    async close() {
      closed = true
      listeners.clear()
      const request = listening
      listening = undefined
      if (request) await (await request).unlisten()
    },
  }
}
