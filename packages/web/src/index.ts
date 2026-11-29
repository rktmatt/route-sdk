import {
  actorFromSource,
  createRouteRuntime,
  followLive,
  MANIFEST_PATH,
  type ActResponse,
  type RouteAgent,
  type RouteEvent,
  type RouteRuntime,
  type RouteRuntimeOptions,
  type SurfaceOpeners,
} from "@route-sdk/client"

let current: RouteRuntime | undefined

/**
 * Create the page's runtime and make it the one every helper and `<route-surface>` uses.
 * Also adds `<link rel="agent-capabilities">` to `<head>` unless `manifestLink` is `false`.
 */
export function createRouteSdk(options: RouteRuntimeOptions & { manifestLink?: boolean } = {}): RouteRuntime {
  const { manifestLink = true, ...runtimeOptions } = options
  current = createRouteRuntime(runtimeOptions)
  if (manifestLink && typeof document !== "undefined" && !document.querySelector('link[rel="agent-capabilities"]')) {
    const link = document.createElement("link")
    link.rel = "agent-capabilities"
    link.href = MANIFEST_PATH
    link.type = "application/json"
    document.head.append(link)
  }
  return current
}

/** Use an existing runtime as the page's runtime. */
export function setRouteRuntime(runtime: RouteRuntime): void {
  current = runtime
}

export function getRouteRuntime(): RouteRuntime {
  if (!current) throw new Error("Route SDK is not installed. Call createRouteSdk() first.")
  return current
}

export function getRouteAgent(): RouteAgent {
  return getRouteRuntime().agent
}

/** Register how the page can open a surface. Returns the function that unregisters it. */
export function registerSurface(id: string, openers: SurfaceOpeners): () => void {
  return getRouteRuntime().registerSurface(id, openers)
}

/**
 * Call a capability from the app's own UI. Pass the `source` from a UI SDK `action` event's
 * `detail`: a press made by an agent runs as the agent, so a user-owned capability hands off.
 *
 * ```ts
 * button.addEventListener("action", (event) => {
 *   event.detail.waitUntil(runCapability("account.update-profile", input, { source: event.detail.source }))
 * })
 * ```
 */
export function runCapability(
  id: string,
  input: unknown,
  options: { kind?: "action" | "query"; source?: string; idempotencyKey?: string } = {},
): Promise<ActResponse> {
  return getRouteRuntime().call(options.kind ?? "action", id, input, {
    actor: actorFromSource(options.source),
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
  })
}

/**
 * Follow a live query from the app's own UI, as the user: `listener` gets the current result, then each update the
 * server pushes. Returns the function that stops it. To change the input, stop it and watch again.
 *
 * ```ts
 * const stop = watchCapability("account.profile", {}, (result) => render(result))
 * ```
 */
export function watchCapability(id: string, input: unknown, listener: (result: ActResponse) => void): () => void {
  return followLive(getRouteRuntime().live(id, input ?? {}, { actor: "user" }), listener)
}

/**
 * Pre-fill a surface with what an agent proposed when its call was handed off to the user.
 * `apply` runs now if a draft is waiting (after `options.after`), and again whenever a new one arrives.
 * Secret fields are already removed; treat the rest as untrusted input. Returns the function that stops it.
 */
export function onHandoffDraft(
  capability: string,
  apply: (draft: Record<string, unknown>) => void,
  options: { after?: () => Promise<unknown> } = {},
): () => void {
  const runtime = getRouteRuntime()
  let active = true
  const ready = options.after?.()
  const take = async () => {
    // If loading current values failed, the agent\'s proposal is still worth showing.
    await Promise.resolve(ready).catch(() => {})
    if (!active) return
    const draft = runtime.takeDraft(capability)
    if (draft) apply(draft)
  }
  void take()
  const stop = runtime.onDraft((id) => void (id === capability && take()))
  return () => {
    active = false
    stop()
  }
}

/** Listen to capability lifecycle events on the page. Returns the function that stops it. */
export function onRouteEvent(listener: (event: RouteEvent) => void): () => void {
  return getRouteRuntime().agent.onEvent(listener)
}

export interface RouteDraftEventDetail {
  capability: string
  draft: Record<string, unknown>
}

// Lets this module load where there is no DOM (SSR, tests in Node) without defining anything.
const Base: typeof HTMLElement =
  typeof HTMLElement === "undefined" ? (function NoDom() {} as unknown as typeof HTMLElement) : HTMLElement

/**
 * `<route-surface surface="security.password" kind="embedded" capability="account.change-password">`
 *
 * A capability surface the agent can open:
 * - `kind="embedded"` (default): opening removes `hidden` from the element.
 * - `kind="modal"`: opening calls `showModal()` on the `<dialog>` inside it.
 *
 * It carries `data-surface` only while it is shown, which is what `open()` waits for. With a
 * `capability`, it dispatches a `route-draft` event (`detail: { capability, draft }`) when it is shown
 * with a handed-off draft waiting, and when a new draft arrives while it is shown.
 */
export class RouteSurfaceElement extends Base {
  static observedAttributes: string[] = ["surface", "kind", "capability"]

  /** The runtime to register with. Defaults to the one from `createRouteSdk()`. */
  runtime: RouteRuntime | undefined

  #cleanup: (() => void)[] = []
  #shown = false

  get surface(): string | null {
    return this.getAttribute("surface")
  }

  get kind(): "embedded" | "modal" {
    return this.getAttribute("kind") === "modal" ? "modal" : "embedded"
  }

  get dialog(): HTMLDialogElement | null {
    return this.querySelector("dialog")
  }

  /** Show the surface, the way an agent's `open()` does. */
  show(): void {
    if (this.kind === "modal") {
      const dialog = this.dialog
      if (!dialog) throw new Error(`<route-surface surface="${this.surface}" kind="modal"> needs a <dialog> inside it.`)
      if (!dialog.open) dialog.showModal()
    } else {
      this.hidden = false
    }
    this.#sync()
  }

  connectedCallback(): void {
    this.#connect()
  }

  disconnectedCallback(): void {
    this.#disconnect()
  }

  attributeChangedCallback(): void {
    if (!this.isConnected) return
    this.#disconnect()
    this.#connect()
  }

  #connect(): void {
    const id = this.surface
    if (!id) throw new Error("<route-surface> needs a surface attribute.")
    const runtime = this.runtime ?? getRouteRuntime()
    this.#cleanup.push(runtime.registerSurface(id, { [this.kind]: () => this.show() }))

    const observer = new MutationObserver(() => this.#sync())
    observer.observe(this, { attributes: true, attributeFilter: ["hidden", "open"], subtree: true })
    this.#cleanup.push(() => observer.disconnect())

    const capability = this.getAttribute("capability")
    if (capability)
      this.#cleanup.push(runtime.onDraft((c) => void (c === capability && this.#shown && this.#takeDraft())))

    this.#shown = false
    this.#sync()
  }

  #disconnect(): void {
    for (const cleanup of this.#cleanup.splice(0)) cleanup()
  }

  #isShown(): boolean {
    return this.kind === "modal" ? !!this.dialog?.open : !this.hidden
  }

  #sync(): void {
    const shown = this.#isShown()
    const id = this.surface
    if (shown && id) this.setAttribute("data-surface", id)
    else this.removeAttribute("data-surface")
    if (shown && !this.#shown) this.#takeDraft()
    this.#shown = shown
  }

  #takeDraft(): void {
    const capability = this.getAttribute("capability")
    const draft = capability ? (this.runtime ?? current)?.takeDraft(capability) : undefined
    if (!capability || !draft) return
    this.dispatchEvent(
      new CustomEvent<RouteDraftEventDetail>("route-draft", { detail: { capability, draft }, bubbles: true }),
    )
  }
}

/** Define `<route-surface>` (or `tag`). Safe to call more than once. */
export function defineRouteSurface(tag = "route-surface"): void {
  if (!customElements.get(tag)) customElements.define(tag, class extends RouteSurfaceElement {})
}

declare global {
  interface HTMLElementTagNameMap {
    "route-surface": RouteSurfaceElement
  }
  interface HTMLElementEventMap {
    "route-draft": CustomEvent<RouteDraftEventDetail>
  }
}
