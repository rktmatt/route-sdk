declare module "#route-sdk/capabilities" {
  import type { Capability } from "@route-sdk/core"
  export const capabilities: Capability[]
}

declare module "#route-sdk/context" {
  import type { ResolvedContext } from "@route-sdk/server"
  import type { H3Event } from "h3"
  const context: ((event: H3Event) => ResolvedContext | Promise<ResolvedContext>) | undefined
  export default context
}

declare module "#route-sdk/options" {
  const options: { basePath: string; allowedOrigins?: string[]; simulation?: boolean }
  export default options
}

declare module "#route-sdk/store" {
  import type { ExecutionStore } from "@route-sdk/core"
  const store: ExecutionStore | undefined
  export default store
}

declare module "#route-sdk/events" {
  import type { EventBus } from "@route-sdk/core"
  const events: EventBus | undefined
  export default events
}

declare module "#route-sdk/idempotency" {
  import type { IdempotencyStore } from "@route-sdk/core"
  const idempotency: IdempotencyStore | undefined
  export default idempotency
}

declare module "#route-sdk/grants" {
  import type { GrantStore } from "@route-sdk/core"
  import type { GrantOptions } from "@route-sdk/server"
  const grants: GrantStore | GrantOptions | false | undefined
  export default grants
}

declare module "#imports" {
  import type { H3Event } from "h3"
  import type { Ref } from "vue"
  export function useRuntimeConfig(event?: H3Event): { app: { baseURL: string } }
  export { inject, watch } from "vue"
  /** Nuxt's, auto-imported with `experimental.webmcp` on. */
  export function useAgentActivity(): { activities: Readonly<Ref<readonly unknown[]>> }
}
