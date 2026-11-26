import { createMemoryGrantStore } from "@route-sdk/store-memory"

/**
 * Turns delegation grants on: the agent asks once, the person approves which capabilities and for how long, and
 * every agent call checks the grant. Demo only: grants live in memory. A real app uses `createPostgresGrantStore`
 * from `@route-sdk/store-sql`.
 */
export default { store: createMemoryGrantStore(), defaultTtlMs: 60 * 60 * 1000 }
