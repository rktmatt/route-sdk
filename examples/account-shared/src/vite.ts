import { createRouteHandler } from "@route-sdk/server"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Connect, Plugin } from "vite"
import { newSessionCookie, readSession, routeOptions, SESSION_COOKIE } from "./index.ts"

/**
 * Serves the Route SDK endpoints from Vite's dev and preview servers, for the examples that have
 * no server framework (React, Solid, web components). In production, mount `createRouteHandler()`
 * in your own backend (Hono, Express, a worker, …): it takes a `Request` and returns a `Response`.
 */
export function routeSdkDevServer(): Plugin {
  const handler = createRouteHandler(routeOptions)

  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    void handle(req, res).then((handled) => handled || next(), next)
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    // Demo only: give each browser its own fake account.
    if (!readSession(req.headers.cookie)) {
      const { session, cookie } = newSessionCookie()
      res.setHeader("set-cookie", cookie)
      req.headers.cookie = [req.headers.cookie, `${SESSION_COOKIE}=${session}`].filter(Boolean).join("; ")
    }
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`)
    if (!handler.matches(url.pathname)) return false

    const body = req.method === "GET" || req.method === "HEAD" ? undefined : new Uint8Array(await readBody(req))
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === "string") headers.set(key, value)
      else if (value) headers.set(key, value.join(", "))
    }
    const response = await handler(
      new Request(url, { method: req.method ?? "GET", headers, ...(body ? { body } : {}) }),
    )
    if (!response) return false
    res.statusCode = response.status
    response.headers.forEach((value, key) => res.setHeader(key, value))
    res.end(Buffer.from(await response.arrayBuffer()))
    return true
  }

  return {
    name: "route-sdk-dev-server",
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
    transformIndexHtml: () => [
      {
        tag: "link",
        attrs: { rel: "agent-capabilities", href: "/.well-known/agent-capabilities.json", type: "application/json" },
        injectTo: "head",
      },
    ],
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => resolve(Buffer.concat(chunks)))
    req.on("error", reject)
  })
}
