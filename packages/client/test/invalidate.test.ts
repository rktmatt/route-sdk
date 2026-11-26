import { MANIFEST_PATH } from "@route-sdk/core"
import { describe, expect, it, vi } from "vitest"
import { createRouteRuntime, invalidateOnAction, routeQueryKey } from "../src/index.ts"
import { fakeFetch, fakeUi } from "./helpers.ts"

const entry = (id: string, kind: "query" | "action", invalidatedBy?: string[]) => ({
  id,
  kind,
  version: 1,
  description: "",
  owner: "shared",
  inputSchema: null,
  annotations: {},
  secretFields: [],
  surfaces: [],
  ...(invalidatedBy ? { invalidatedBy } : {}),
})

describe("invalidateOnAction", () => {
  it("names each query an action invalidates, once it completes", async () => {
    const fetch = fakeFetch({
      [MANIFEST_PATH]: () => ({
        manifest: 1,
        capabilities: [
          entry("account.profile", "query", ["account.update-profile"]),
          entry("account.orders", "query", ["shop.checkout"]),
          entry("account.update-profile", "action"),
        ],
      }),
      "/_route/act": (init) =>
        JSON.parse(String(init?.body)).capability === "account.update-profile"
          ? { status: "ok", output: null }
          : { status: "error", error: { code: "forbidden", message: "No." } },
    })
    const runtime = createRouteRuntime({ fetch, ui: fakeUi(() => []) })
    const invalidate = vi.fn()
    const stop = invalidateOnAction(runtime, invalidate)

    await runtime.call("action", "shop.checkout", {}, { actor: "user" })
    await runtime.call("action", "account.update-profile", {}, { actor: "user" })
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledWith("account.profile"))
    expect(invalidate).toHaveBeenCalledTimes(1)

    stop()
    await runtime.call("action", "account.update-profile", {}, { actor: "user" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(invalidate).toHaveBeenCalledTimes(1)
  })

  it("keys a query by id, then input", () => {
    expect(routeQueryKey("account.profile")).toEqual(["route", "account.profile"])
    expect(routeQueryKey("account.profile", { id: 1 })).toEqual(["route", "account.profile", { id: 1 }])
  })
})
