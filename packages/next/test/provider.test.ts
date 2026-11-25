import { cleanup, render, waitFor } from "@testing-library/react"
import { createElement } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RouteSdkProvider, useRouteAgent } from "../src/index.ts"
import { fakeFetch, fakeUi } from "./fake.ts"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))

afterEach(cleanup)

describe("RouteSdkProvider (next)", () => {
  it("opens page surfaces with the App Router", async () => {
    const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith("/act")
        ? Response.json(
            {
              status: "handoff",
              capability: "account.change-password",
              reason: "user-owned",
              surfaces: [{ id: "p", kind: "page", href: "/settings" }],
            },
            { status: 202 },
          )
        : fakeFetch()(url, init),
    )
    let agent!: ReturnType<typeof useRouteAgent>
    function Grab() {
      agent = useRouteAgent()
      return null
    }
    render(createElement(RouteSdkProvider, { fetch, ui: fakeUi(), openTimeoutMs: 50 }, createElement(Grab)))

    await agent.act({ capability: "account.change-password", input: {} }).catch(() => {})
    await waitFor(() => expect(push).toHaveBeenCalledWith("/settings"))
  })
})
