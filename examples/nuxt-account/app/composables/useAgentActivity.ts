import type { RouteAgent, RouteEvent } from "@route-sdk/client"
import type { ObservedChange } from "@ui-sdk/vue/observe"
import { reactive, ref } from "vue"

export interface ActivityEntry {
  id: number
  at: number
  kind: "call" | "ui" | "handoff" | "done" | "failed"
  text: string
  detail?: string
}

export interface ActiveHandoff {
  capability: string
  surface?: string
  reason: "user-owned" | "confirm"
}

// One activity log per page load, shared by the banner, the card and every surface.
const entries = ref<ActivityEntry[]>([])
const handoffs = reactive(new Map<string, ActiveHandoff>())
const settings = reactive({ bridge: true, panel: true })
let nextId = 0
let started = false
let bridge: RouteAgent | undefined

const PREFS_KEY = "route-sdk-example:dev"

function add(entry: Omit<ActivityEntry, "id" | "at">): void {
  entries.value.unshift({ id: ++nextId, at: Date.now(), ...entry })
  if (entries.value.length > 200) entries.value.length = 200
}

function onRouteEvent(event: RouteEvent): void {
  switch (event.type) {
    case "agent.called":
      add({
        kind: "call",
        text: `${event.method}${event.target ? ` ${event.target}` : ""}`,
        detail: `${event.outcome} · ${event.ms}ms`,
      })
      return
    case "handoff.requested":
      handoffs.set(event.capability, { capability: event.capability, reason: event.reason })
      add({ kind: "handoff", text: `handed to you: ${event.capability}`, detail: event.reason })
      return
    case "handoff.opened": {
      const current = handoffs.get(event.capability)
      handoffs.set(event.capability, {
        capability: event.capability,
        reason: current?.reason ?? "user-owned",
        surface: event.surface,
      })
      add({ kind: "handoff", text: `opened ${event.surface} for you` })
      return
    }
    case "handoff.dismissed": {
      const current = handoffs.get(event.capability)
      // Still open on the server: the agent or the person can open it again.
      if (current) handoffs.set(event.capability, { capability: current.capability, reason: current.reason })
      add({ kind: "handoff", text: `${event.surface} closed`, detail: "the handoff is still open" })
      return
    }
    case "action.completed":
      if (event.actor === "user") handoffs.delete(event.capability)
      add({ kind: "done", text: `${event.capability} completed`, detail: `by ${event.actor}` })
      return
    case "handoff.completed":
      // From the workflow's stream: the person finished, in this tab or another one.
      handoffs.delete(event.capability)
      add({ kind: "done", text: `you finished ${event.capability}`, detail: event.workflowId })
      return
    case "action.failed":
      add({ kind: "failed", text: `${event.capability} failed`, detail: `${event.code} · by ${event.actor}` })
      return
    case "grant.approved":
      add({ kind: "done", text: `you approved ${event.grant.agent.name}`, detail: event.grant.scopes.join(", ") })
      return
    case "grant.denied":
      add({ kind: "failed", text: "you refused the agent", detail: event.scopes.join(", ") })
  }
}

function onUiChange(change: ObservedChange): void {
  // Popups opening and closing while the agent picks an item are noise: show the values it set.
  if (change.source !== "agent" || change.key === "open") return
  const value = typeof change.value === "string" ? `"${change.value}"` : JSON.stringify(change.value)
  add({ kind: "ui", text: `${change.label ?? change.component} ${change.key} → ${value}` })
}

function applyBridge(): void {
  if (!bridge) return
  if (settings.bridge) Object.defineProperty(window, "routeSdk", { value: bridge, configurable: true })
  else delete (window as { routeSdk?: unknown }).routeSdk
}

function save(): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(settings))
  } catch {}
}

/** Dev-only view of what agents do on this page, through Route SDK and UI SDK primitives. */
export function useAgentActivity() {
  return {
    entries,
    handoffs,
    settings,
    /** `dev` lets the banner add and remove `window.routeSdk`; outside dev the module config decides. */
    start(agent: RouteAgent, { dev }: { dev: boolean }): void {
      if (started) return
      started = true
      if (dev) {
        bridge = agent
        try {
          Object.assign(settings, JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}"))
        } catch {}
        applyBridge()
      }
      agent.onEvent(onRouteEvent)
      agent.subscribe(onUiChange)
    },
    setBridge(on: boolean): void {
      settings.bridge = on
      applyBridge()
      save()
      add({ kind: "call", text: on ? "bridge exposed on window.routeSdk" : "bridge removed from window" })
    },
    setPanel(on: boolean): void {
      settings.panel = on
      save()
    },
    dismissHandoff(capability: string): void {
      handoffs.delete(capability)
    },
    clear(): void {
      entries.value = []
    },
  }
}
