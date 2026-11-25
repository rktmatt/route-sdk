import { createMemoryStore } from "@route-sdk/store-memory"

/**
 * Demo only: history lives in memory and resets on restart. A real app passes a durable store here
 * (`@route-sdk/store-sql` once it ships). With a store, actions are recorded and handoffs open workflows.
 */
export default createMemoryStore()
