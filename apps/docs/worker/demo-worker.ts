/// <reference lib="webworker" />
// The live demo's server, in a service worker: GitHub Pages serves files only. It is the same `createRouteHandler`
// an app mounts in Nitro or Hono, with the example's own capabilities, answering real HTTP requests from the page.
// Built by `build-worker.ts` when the site is generated.
import { DEFAULT_BASE_PATH, MANIFEST_PATH } from "@route-sdk/core"
import { createRouteHandler, type RouteHandler } from "@route-sdk/server"
import {
  createMemoryGrantStore,
  createMemoryStore,
  type MemoryGrantStoreSnapshot,
  type MemoryStoreSnapshot,
} from "@route-sdk/store-memory"
import { capabilities } from "virtual:demo-capabilities"
import { accountFor, type Account } from "../../../examples/nuxt-account/server/utils/account-store"

declare const self: ServiceWorkerGlobalScope

/** What the browser keeps between runs of the worker, which it stops when idle. */
interface Saved {
  session: string
  account: Account
  store: MemoryStoreSnapshot
  grants: MemoryGrantStoreSnapshot
}

const base = new URL(self.registration.scope).pathname.replace(/\/+$/, "")
const basePath = `${base}${DEFAULT_BASE_PATH}`
const manifestPath = `${base}${MANIFEST_PATH}`

// ── IndexedDB: one record holds the visitor's whole demo ──
const KEY = "demo"
/** Settles with an IndexedDB request or transaction. */
const settled = <T>(target: IDBRequest<T> | IDBTransaction, value: () => T) =>
  new Promise<T>((resolve, reject) => {
    target.addEventListener(target instanceof IDBTransaction ? "complete" : "success", () => resolve(value()))
    target.addEventListener("error", () => reject(target.error))
  })
let db: Promise<IDBDatabase> | undefined
const database = () =>
  (db ??= (() => {
    const open = indexedDB.open("route-sdk-demo", 1)
    open.addEventListener("upgradeneeded", () => open.result.createObjectStore("state"))
    return settled(open, () => open.result)
  })())
async function load(): Promise<Saved | undefined> {
  const get = (await database()).transaction("state").objectStore("state").get(KEY)
  return settled(get, () => get.result as Saved | undefined)
}
async function write(saved: Saved): Promise<void> {
  const tx = (await database()).transaction("state", "readwrite")
  tx.objectStore("state").put(saved, KEY)
  return settled(tx, () => undefined)
}

// ── The handler, built once from what was saved ──
let snapshot: () => Saved = () => {
  throw new Error("The demo isn't loaded yet.")
}
let pending: Promise<void> | undefined
let dirty = false
/** Saves after every write; writes that land while saving are saved by the next round. */
function save(): Promise<void> {
  dirty = true
  pending ??= (async () => {
    while (dirty) {
      dirty = false
      await write(snapshot())
    }
  })()
    .catch((error) => console.error("Route SDK demo: couldn't save the demo.", error))
    .finally(() => {
      pending = undefined
      if (dirty) void save()
    })
  return pending
}

/** Calls `save` after each of the methods that change the object. */
function savingAfter<T extends object>(target: T, writes: (keyof T)[]): T {
  for (const name of writes) {
    const method = target[name] as (...args: unknown[]) => unknown
    Object.assign(target, {
      [name]: async (...args: unknown[]) => {
        try {
          return await method.apply(target, args)
        } finally {
          void save()
        }
      },
    })
  }
  return target
}

async function start(): Promise<RouteHandler> {
  const saved = await load().catch(() => undefined)
  const session = saved?.session ?? crypto.randomUUID()
  // The example's account store, so the demo account starts as it does on a server.
  const account = accountFor(session)
  if (saved) Object.assign(account, saved.account)
  const store = savingAfter(createMemoryStore(saved ? { initial: saved.store } : {}), ["append", "checkpoint"])
  const grants = savingAfter(createMemoryGrantStore(saved ? { initial: saved.grants } : {}), [
    "createGrant",
    "revokeGrant",
    "revokeAll",
    "createTicket",
    "takeTicket",
  ])
  snapshot = () => ({ session, account, store: store.snapshot(), grants: grants.snapshot() })
  if (!saved) await save()

  return createRouteHandler({
    capabilities,
    basePath,
    manifestPath,
    store,
    grants: { store: grants, defaultTtlMs: 60 * 60 * 1000 },
    // Every account here is fake: an agent may play the visitor (docs/design/013).
    simulation: true,
    // Every visitor is signed in as their own fake user, kept in this browser.
    context: () => ({
      principal: { authenticated: true, userId: `demo-${session.slice(0, 8)}`, sessionId: session },
      ctx: { account },
    }),
  })
}

let handler: Promise<RouteHandler> | undefined

self.addEventListener("install", () => void self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))
// A hard reload leaves the page outside the worker: the page asks to be taken back.
self.addEventListener("message", (event) => {
  if (event.data === "claim") event.waitUntil(self.clients.claim())
})

/**
 * The request as a server would get it. Browsers hide `Origin` from a worker's scripts, so the handler's
 * same-origin check would refuse every write: the worker makes that check itself and passes the origin on. Only a
 * page of this site, not a navigation from another one, gets it.
 */
async function asServerSees(event: FetchEvent): Promise<Request> {
  const request = event.request
  const client = event.clientId ? await self.clients.get(event.clientId) : undefined
  if (request.mode === "navigate" || !client || new URL(client.url).origin !== self.location.origin) return request
  // A Headers object of its own isn't bound by the rules of a request's headers.
  const headers = new Headers(request.headers)
  headers.set("origin", self.location.origin)
  return Object.defineProperty(request, "headers", { value: headers })
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname !== manifestPath && !url.pathname.startsWith(`${basePath}/`)) return
  handler ??= start()
  const response = Promise.all([handler, asServerSees(event)])
    .then(([handle, request]) => handle(request))
    .then((answer) => answer ?? fetch(event.request))
  event.respondWith(response)
  // Capabilities change the account in place: save once the request is answered.
  event.waitUntil(response.then(save, () => {}))
})
