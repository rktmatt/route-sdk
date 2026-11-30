/** What the server tells its subscribers. Never carries input. */
export type ServerEvent =
  | { type: "action.completed"; capability: string; userId?: string }
  /** The person revoked a grant: streams held under it end at once. */
  | { type: "grant.revoked"; grantId: string; userId: string }

/**
 * Carries server events to live subscribers. The default works within one process. With several instances,
 * pass one backed by shared infrastructure, such as `createPostgresEventBus` from `@route-sdk/store-sql`.
 */
export interface EventBus {
  publish(event: ServerEvent): void
  subscribe(listener: (event: ServerEvent) => void): () => void
}
