import type { ProjectedEvent, ExecutionEvent } from "@route-sdk/core"
import { test, type TestAPI } from "vitest"
import {
  createRouteHarness,
  simulateUser,
  type RouteHarness,
  type RouteHarnessOptions,
  type TestAgent,
  type TestStore,
  type TestUser,
} from "./harness.ts"
import { replay, type ReplayOptions, type ReplayResult } from "./replay.ts"
import { installMatchers } from "./matchers.ts"

export {
  createRouteHarness,
  readAll,
  RouteTestError,
  simulateUser,
  type CallInput,
  type RouteHarness,
  type RouteHarnessOptions,
  type TestAgent,
  type TestGrantAnswer,
  type TestGrantRequest,
  type TestResponse,
  type TestStore,
  type TestUser,
} from "./harness.ts"
export type { EventSource } from "./matchers.ts"
export { replay, type ComparedEvent, type ReplayDifference, type ReplayOptions, type ReplayResult } from "./replay.ts"

installMatchers()

/** What each test gets. Each test has its own handler, store and data. */
export interface RouteFixtures {
  /** The agent, calling the app as `agent`. */
  agent: TestAgent
  /** The person, simulated. Using it runs `simulateUser`'s guard. */
  user: TestUser
  /** The store, as each audience reads it. */
  store: TestStore
  /** Run a recorded workflow again, in a fresh harness made from the same options. */
  replay: (recorded: readonly (ProjectedEvent | ExecutionEvent)[], options?: ReplayOptions) => Promise<ReplayResult>
  /** The harness itself: the handler and raw requests. */
  harness: RouteHarness
}

/**
 * A vitest `test` with the app's fixtures. Each test gets a fresh handler, store and context.
 *
 * ```ts
 * const defineTest = createRouteTest({ capabilities, ctx: () => ({ account: freshAccount() }) })
 *
 * defineTest("the agent hands the password change to the person", async ({ agent, user, store }) => {
 *   const r = await agent.act({ capability: "account.change-password" })
 *   await user.complete(r.workflowId!, { current: "old", next: "n3w-Secret!" })
 *   await expect(store.read(r.workflowId!)).not.toContainValue("n3w-Secret!")
 * })
 * ```
 */
export function createRouteTest<Context = unknown>(options: RouteHarnessOptions<Context>): TestAPI<RouteFixtures> {
  return test.extend<RouteFixtures>({
    // oxlint-disable-next-line no-empty-pattern -- vitest reads fixture dependencies from this destructuring.
    harness: async ({}, use) => {
      await use(createRouteHarness(options))
    },
    agent: async ({ harness }, use) => {
      await use(harness.agent)
    },
    // Lazy, like every fixture: a test that never asks for the person never runs the guard.
    user: async ({ harness }, use) => {
      await use(simulateUser(harness))
    },
    store: async ({ harness }, use) => {
      await use(harness.store)
    },
    // oxlint-disable-next-line no-empty-pattern -- vitest reads fixture dependencies from this destructuring.
    replay: async ({}, use) => {
      // A fresh harness each time: the recording's workflow id must be free.
      await use((recorded, replayOptions) => replay(createRouteHarness(options), recorded, replayOptions))
    },
  })
}
