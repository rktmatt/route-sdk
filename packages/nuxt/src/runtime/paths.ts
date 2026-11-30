/**
 * A path under the app's `app.baseURL`. Nitro strips the base before routing, but the browser, the `Request` the
 * handlers build, and links all use the full path.
 */
export function withBase(baseURL: string | undefined, path: string): string {
  const base = (baseURL ?? "/").replace(/\/+$/, "")
  return `${base}/${path.replace(/^\/+/, "")}`
}
