import { createRouteHandler, MANIFEST_PATH, type RouteHandlerOptions } from "@route-sdk/server"

export type { ResolvedContext, RouteHandlerOptions } from "@route-sdk/server"

// Structural types, so this works with SvelteKit 2 and 3 without importing it.
interface ResolveOptions {
  transformPageChunk?: (input: { html: string; done: boolean }) => string | undefined | Promise<string | undefined>
}

/** Assignable to SvelteKit's `Handle`. */
export type RouteHandle = <Event extends { request: Request; url: URL }>(input: {
  event: Event
  resolve: (event: Event, options?: ResolveOptions) => Response | Promise<Response>
}) => Promise<Response>

export interface RouteHandleOptions<Context = unknown> extends RouteHandlerOptions<Context> {
  /** Add `<link rel="agent-capabilities">` to every page's `<head>`. Defaults to `true`. */
  manifestLink?: boolean
}

const link = `<link rel="agent-capabilities" href="${MANIFEST_PATH}" type="application/json">`

/**
 * A SvelteKit `handle` that answers Route SDK requests and passes everything else on.
 * Export it from `src/hooks.server.ts`, or combine it with others using `sequence()`.
 */
export function createRouteHandle<Context = unknown>(options: RouteHandleOptions<Context>): RouteHandle {
  const { manifestLink = true, ...handlerOptions } = options
  const handler = createRouteHandler(handlerOptions)
  return async ({ event, resolve }) => {
    if (handler.matches(event.url.pathname)) {
      const response = await handler(event.request)
      if (response) return response
    }
    if (!manifestLink) return resolve(event)
    let added = false
    return resolve(event, {
      transformPageChunk: ({ html }) => {
        if (added || !html.includes("</head>")) return html
        added = true
        return html.replace("</head>", `${link}</head>`)
      },
    })
  }
}
