import {
  defineAction,
  GRANT_STORE_CONTRACT,
  STORE_CONTRACT,
  type ExecutionStore,
  type GrantStore,
} from "@route-sdk/core"
import { createMemoryGrantStore, createMemoryStore } from "@route-sdk/store-memory"
import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createRouteHandler, type RouteHandlerOptions } from "../src/index.ts"

const rename = defineAction({
  id: "account.rename",
  description: "Rename.",
  input: z.object({ name: z.string() }),
  owner: "shared",
  permission: () => true,
  handler: ({ name }) => ({ name }),
})

const manifestOf = async (options: Omit<RouteHandlerOptions, "capabilities">) => {
  const handle = createRouteHandler({ capabilities: [rename], ...options })
  const response = await handle(new Request("https://shop.test/.well-known/agent-capabilities.json"))
  return (await response!.json()) as { simulation?: boolean }
}

/** A store that says nothing about its data, as one for real data does. */
const realStore = (): ExecutionStore => {
  const { simulation: _, ...store } = createMemoryStore()
  return store as ExecutionStore
}
const realGrants = (): GrantStore => {
  const { simulation: _, ...store } = createMemoryGrantStore()
  return store as GrantStore
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("simulation", () => {
  it("says so in the manifest when asked, over fake data, outside production", async () => {
    const manifest = await manifestOf({
      simulation: true,
      store: createMemoryStore(),
      grants: { store: createMemoryGrantStore() },
    })
    expect(manifest.simulation).toBe(true)
  })

  it("is off unless asked", async () => {
    expect(await manifestOf({ store: createMemoryStore() })).not.toHaveProperty("simulation")
  })

  it.each([
    [
      "in production",
      () => vi.stubEnv("NODE_ENV", "production"),
      { store: createMemoryStore(), grants: false as const },
    ],
    ["without a store", () => {}, {}],
    ["over a store for real data", () => {}, { store: realStore() }],
    ["over a grant store for real data", () => {}, { store: createMemoryStore(), grants: { store: realGrants() } }],
  ])("refuses %s, and says why", async (_, setup, options) => {
    setup()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await manifestOf({ simulation: true, ...options })).not.toHaveProperty("simulation")
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^Route SDK: not a simulation/))
  })

  it("leaves the stores' contracts alone", () => {
    expect(createMemoryStore()).toMatchObject({ contract: STORE_CONTRACT, simulation: true })
    expect(createMemoryGrantStore()).toMatchObject({ grantContract: GRANT_STORE_CONTRACT, simulation: true })
  })
})
