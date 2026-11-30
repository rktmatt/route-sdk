import { scopeMatches, type GrantView, type Manifest } from "@route-sdk/core"

/** What the person is asked to approve. */
export interface GrantRequest {
  /**
   * `claimed`: the name is the agent's own, which nothing in the page can check. Show it as a claim. Otherwise the
   * app chose it, through the runtime's `agentName` option.
   */
  agent: { name: string; claimed: boolean }
  /** Each scope asked for, with the capabilities it covers. */
  scopes: { scope: string; capabilities: { id: string; title?: string; description: string }[] }[]
  ttl: { defaultTtlMs: number; maxTtlMs: number }
}

/** What the person approved: some of the scopes asked for, for some time. */
export interface GrantDecision {
  scopes: string[]
  ttlMs: number
}

/**
 * Asks the person, in UI the agent can't drive. Resolves with what they approved, or null if they refused.
 * Replace the built-in dialog with the `connect` runtime option.
 */
export type GrantPrompt = (request: GrantRequest) => Promise<GrantDecision | null>

export interface HeldGrant {
  token: string
  grant: GrantView
}

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const EXPIRIES = [HOUR, 8 * HOUR, DAY, 7 * DAY, 30 * DAY]

export function grantRequest(
  agent: GrantRequest["agent"],
  scopes: readonly string[],
  manifest: Manifest | undefined,
  ttl: GrantRequest["ttl"],
): GrantRequest {
  const entries = manifest?.capabilities ?? []
  return {
    agent: { ...agent },
    scopes: scopes.map((scope) => ({
      scope,
      capabilities: entries
        .filter((entry) => scopeMatches([scope], entry.id))
        .map((entry) => ({
          id: entry.id,
          ...(entry.title ? { title: entry.title } : {}),
          description: entry.description,
        })),
    })),
    ttl,
  }
}

function label(ms: number): string {
  if (ms % DAY === 0) return ms === DAY ? "1 day" : `${ms / DAY} days`
  if (ms % HOUR === 0) return ms === HOUR ? "1 hour" : `${ms / HOUR} hours`
  return `${Math.round(ms / 60_000)} minutes`
}

/** Expiries to offer: the usual ones up to the maximum, and the default. */
export function expiryChoices(ttl: GrantRequest["ttl"]): number[] {
  const choices = new Set(EXPIRIES.filter((ms) => ms <= ttl.maxTtlMs))
  choices.add(ttl.defaultTtlMs)
  return [...choices].toSorted((a, b) => a - b)
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  style: Partial<CSSStyleDeclaration> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  Object.assign(node.style, style)
  if (text !== undefined) node.textContent = text
  return node
}

/**
 * Whether the page runs in a frame another origin owns. That origin could lay its own page over the dialog and
 * trick the person into pressing Approve (clickjacking).
 */
export function framedCrossOrigin(win: Window = window): boolean {
  if (win.self === win.top) return false
  // Every ancestor, where the browser lists them (Chromium, Safari); a same-origin top alone can hide a foreign
  // frame between it and the page.
  const ancestors = win.location.ancestorOrigins
  if (ancestors) return [...ancestors].some((origin) => origin !== win.location.origin)
  try {
    return win.top?.location.origin !== win.location.origin
  } catch {
    return true
  }
}

/**
 * The built-in connect dialog. Refuses in a frame another origin owns (clickjacking): the person can approve from
 * the app's own tab. Drawn by the client, inside `data-agent-confirm`, so UI SDK steps can't press it.
 * Everything from the request is set as text, never as HTML.
 */
export const defaultGrantPrompt: GrantPrompt = (request) =>
  new Promise((resolve) => {
    if (framedCrossOrigin()) {
      console.warn("[route-sdk] Agent connection refused: the page is framed by another origin.")
      resolve(null)
      return
    }
    // Every style is explicit: the host page's CSS reset (Tailwind's preflight, say) must not undo the dialog.
    const dialog = element("dialog", {
      position: "fixed",
      inset: "0",
      margin: "auto",
      height: "fit-content",
      maxWidth: "28rem",
      width: "calc(100% - 2rem)",
      padding: "1.25rem",
      border: "1px solid color-mix(in srgb, CanvasText 20%, transparent)",
      borderRadius: "0.75rem",
      background: "Canvas",
      color: "CanvasText",
      font: "14px/1.45 system-ui, sans-serif",
    })
    dialog.dataset.agentConfirm = ""
    dialog.dataset.surface = "route-grant"
    dialog.setAttribute("aria-labelledby", "route-grant-title")

    const title = element(
      "h2",
      { margin: "0 0 0.25rem", fontSize: "1.05rem" },
      request.agent.claimed
        ? `Let an agent calling itself “${request.agent.name}” act for you?`
        : `Let ${request.agent.name} act for you?`,
    )
    title.id = "route-grant-title"
    const intro = element(
      "p",
      { margin: "0 0 0.75rem", opacity: "0.75" },
      "It can use these capabilities in this session, within what you're allowed to do. It still hands you anything only you may do.",
    )

    const list = element("div", { display: "grid", gap: "0.5rem", marginBottom: "0.75rem" })
    const boxes = request.scopes.map(({ scope, capabilities }) => {
      const row = element("label", { display: "flex", gap: "0.5rem", alignItems: "flex-start", cursor: "pointer" })
      const box = element("input")
      box.type = "checkbox"
      box.checked = true
      box.style.marginTop = "0.2rem"
      box.value = scope
      const text = element("span")
      text.append(element("code", { fontWeight: "600" }, scope))
      const names = capabilities.map((c) => c.title ?? c.description).join(" · ")
      text.append(element("span", { display: "block", opacity: "0.75" }, names || "No capability yet."))
      row.append(box, text)
      list.append(row)
      return box
    })

    const expiryRow = element("label", { display: "flex", gap: "0.5rem", alignItems: "center", marginBottom: "1rem" })
    const select = element("select", {
      padding: "0.25rem 0.5rem",
      border: "1px solid color-mix(in srgb, CanvasText 30%, transparent)",
      borderRadius: "0.375rem",
      background: "Canvas",
      color: "CanvasText",
    })
    for (const ms of expiryChoices(request.ttl)) {
      const option = element("option", {}, label(ms))
      option.value = String(ms)
      option.selected = ms === request.ttl.defaultTtlMs
      select.append(option)
    }
    expiryRow.append(element("span", {}, "For"), select)

    const actions = element("div", { display: "flex", justifyContent: "flex-end", gap: "0.5rem" })
    const button = (primary: boolean): Partial<CSSStyleDeclaration> => ({
      padding: "0.4rem 0.9rem",
      borderRadius: "0.375rem",
      border: "1px solid color-mix(in srgb, CanvasText 30%, transparent)",
      background: primary ? "CanvasText" : "Canvas",
      color: primary ? "Canvas" : "CanvasText",
      fontWeight: primary ? "600" : "400",
      cursor: "pointer",
    })
    const deny = element("button", button(false), "Deny")
    deny.type = "button"
    const approve = element("button", button(true), "Approve")
    approve.type = "button"
    actions.append(deny, approve)

    for (const box of boxes) {
      box.addEventListener("change", () => {
        approve.disabled = !boxes.some((b) => b.checked)
      })
    }

    let decision: GrantDecision | null = null
    deny.addEventListener("click", () => dialog.close())
    approve.addEventListener("click", () => {
      decision = { scopes: boxes.filter((b) => b.checked).map((b) => b.value), ttlMs: Number(select.value) }
      dialog.close()
    })
    dialog.addEventListener("close", () => {
      dialog.remove()
      resolve(decision)
    })

    dialog.append(title, intro, list, expiryRow, actions)
    document.body.append(dialog)
    dialog.showModal()
    deny.focus()
  })

/** The grant this origin holds, shared by every tab through `localStorage`. */
export function grantStorage(basePath: string): {
  read(): HeldGrant | undefined
  write(held: HeldGrant | undefined): void
  onChange(listener: (held: HeldGrant | undefined) => void): void
} {
  const key = `route-sdk:grant:${basePath}`
  const parse = (raw: string | null): HeldGrant | undefined => {
    if (!raw) return undefined
    try {
      const value = JSON.parse(raw) as HeldGrant
      return typeof value.token === "string" && typeof value.grant?.id === "string" ? value : undefined
    } catch {
      return undefined
    }
  }
  return {
    read() {
      try {
        return parse(globalThis.localStorage?.getItem(key) ?? null)
      } catch {
        return undefined
      }
    },
    write(held) {
      try {
        if (held) globalThis.localStorage?.setItem(key, JSON.stringify(held))
        else globalThis.localStorage?.removeItem(key)
      } catch {
        // Storage blocked: the grant lives in this tab only.
      }
    },
    onChange(listener) {
      if (typeof window === "undefined") return
      window.addEventListener("storage", (event) => {
        if (event.key === key) listener(parse(event.newValue))
      })
    },
  }
}
