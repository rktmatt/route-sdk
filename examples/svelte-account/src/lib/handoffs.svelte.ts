import { getRouteAgent } from "@route-sdk/svelte"
import { getContext, onMount, setContext } from "svelte"
import { SvelteMap } from "svelte/reactivity"

type Reason = "user-owned" | "confirm"
const key = Symbol("handoffs")

/** Remembers which capabilities an agent handed to the user, across page changes, until the user completes them. */
export function setHandoffs(): SvelteMap<string, Reason> {
  const handoffs = new SvelteMap<string, Reason>()
  const agent = getRouteAgent()
  onMount(() =>
    agent.onEvent((event) => {
      if (event.type === "handoff.requested") handoffs.set(event.capability, event.reason)
      if (event.type === "action.completed" && event.actor === "user") handoffs.delete(event.capability)
    }),
  )
  setContext(key, handoffs)
  return handoffs
}

export function getHandoffs(): SvelteMap<string, Reason> {
  return getContext(key)
}
