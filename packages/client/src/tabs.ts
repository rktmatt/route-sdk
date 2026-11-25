/** Messages between tabs of one origin. */
type TabMessage =
  | { type: "focus"; tab: string; at: number }
  | { type: "hello" }
  | { type: "follow"; workflowId: string }

export interface Tabs {
  /** Whether this tab last had focus, so it should open a surface nobody here asked for. */
  hasFocus(): boolean
  /** Ask the other tabs to follow a workflow too. */
  follow(workflowId: string): void
  onFollow(listener: (workflowId: string) => void): void
}

/**
 * Elects the tab that last had focus, through a `BroadcastChannel` (docs/design/007). Without one, each tab acts
 * alone and counts as focused.
 */
export function createTabs(
  name = "route-sdk",
  env: {
    Channel?: typeof BroadcastChannel | undefined
    window?: Pick<Window, "addEventListener">
    document?: Pick<Document, "addEventListener" | "hasFocus" | "visibilityState">
  } = {},
): Tabs {
  const Channel = "Channel" in env ? env.Channel : globalThis.BroadcastChannel
  const win = env.window ?? (typeof window === "undefined" ? undefined : window)
  const doc = env.document ?? (typeof document === "undefined" ? undefined : document)
  if (!Channel || !win || !doc) return { hasFocus: () => true, follow: () => {}, onFollow: () => {} }

  const tab = crypto.randomUUID()
  const channel = new Channel(name)
  const followers = new Set<(workflowId: string) => void>()
  let focused: { tab: string; at: number } | undefined

  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel is same-origin and takes no targetOrigin.
  const post = (message: TabMessage) => channel.postMessage(message)
  const claim = () => {
    focused = { tab, at: Date.now() }
    post({ type: "focus", ...focused })
  }

  channel.addEventListener("message", (event: MessageEvent<TabMessage>) => {
    const message = event.data
    if (message.type === "focus") {
      if (!focused || message.at >= focused.at) focused = { tab: message.tab, at: message.at }
    } else if (message.type === "hello") {
      // A new tab missed earlier claims: the focused one says so again.
      if (focused?.tab === tab) post({ type: "focus", ...focused })
    } else if (message.type === "follow") {
      for (const listener of followers) listener(message.workflowId)
    }
  })
  win.addEventListener("focus", claim)
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "visible") claim()
  })
  if (doc.hasFocus()) claim()
  else post({ type: "hello" })

  return {
    hasFocus: () => (focused ? focused.tab === tab : doc.visibilityState === "visible"),
    follow: (workflowId) => post({ type: "follow", workflowId }),
    onFollow: (listener) => void followers.add(listener),
  }
}
