"use client"

import { useRouteEvent } from "@route-sdk/next"
import { createContext, useContext, useState, type ReactNode } from "react"

type Reason = "user-owned" | "confirm"
const HandoffsContext = createContext<{ handoffs: Map<string, Reason>; dismiss: (capability: string) => void }>({
  handoffs: new Map(),
  dismiss: () => {},
})

/** Remembers which capabilities an agent handed to the user, across page changes, until the user completes them. */
export function HandoffsProvider({ children }: { children: ReactNode }) {
  const [handoffs, setHandoffs] = useState(new Map<string, Reason>())
  const update = (fn: (next: Map<string, Reason>) => void) =>
    setHandoffs((current) => {
      const next = new Map(current)
      fn(next)
      return next
    })

  useRouteEvent((event) => {
    if (event.type === "handoff.requested") update((next) => next.set(event.capability, event.reason))
    if (event.type === "action.completed" && event.actor === "user") update((next) => next.delete(event.capability))
  })

  return (
    <HandoffsContext.Provider value={{ handoffs, dismiss: (capability) => update((next) => next.delete(capability)) }}>
      {children}
    </HandoffsContext.Provider>
  )
}

/** A capability surface: the element `open()` waits for, and where a handoff gets the user's attention. */
export function Surface({ id, capability, children }: { id: string; capability: string; children: ReactNode }) {
  const { handoffs, dismiss } = useContext(HandoffsContext)
  const reason = handoffs.get(capability)
  return (
    <section data-surface={id} className={reason ? "surface handoff" : "surface"}>
      {reason && (
        <p role="status" className="handoff-note">
          <strong>Your turn. </strong>
          {reason === "confirm"
            ? "The agent prepared this for you. Check the values, then save."
            : "Only you can do this. The agent opened it and handed it to you."}{" "}
          <button type="button" onClick={() => dismiss(capability)}>
            Dismiss
          </button>
        </p>
      )}
      {children}
    </section>
  )
}
