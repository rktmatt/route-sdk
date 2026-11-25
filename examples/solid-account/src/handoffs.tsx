import { useRouteEvent } from "@route-sdk/solid"
import { createContext, createSignal, Show, useContext, type Accessor, type Element } from "solid-js"

type Reason = "user-owned" | "confirm"
type Handoffs = { get: (capability: string) => Reason | undefined; dismiss: (capability: string) => void }
const HandoffsContext = createContext<Handoffs>()

/** Remembers which capabilities an agent handed to the user, across page changes, until the user completes them. */
export function HandoffsProvider(props: { children: Element }) {
  const [handoffs, setHandoffs] = createSignal<Record<string, Reason>>({})
  const without = (capability: string) =>
    setHandoffs((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== capability)))

  useRouteEvent((event) => {
    if (event.type === "handoff.requested") setHandoffs((current) => ({ ...current, [event.capability]: event.reason }))
    if (event.type === "action.completed" && event.actor === "user") without(event.capability)
  })

  return (
    <HandoffsContext value={{ get: (capability) => handoffs()[capability], dismiss: without }}>
      {props.children}
    </HandoffsContext>
  )
}

/** A capability surface: the element `open()` waits for, and where a handoff gets the user's attention. */
export function Surface(props: { id: string; capability: string; children: Element }) {
  const handoffs = useContext(HandoffsContext)
  const reason: Accessor<Reason | undefined> = () => handoffs.get(props.capability)
  return (
    <section data-surface={props.id} class={reason() ? "surface handoff" : "surface"}>
      <Show when={reason()}>
        {(current) => (
          <p role="status" class="handoff-note">
            <strong>Your turn. </strong>
            {current() === "confirm"
              ? "The agent prepared this for you. Check the values, then save."
              : "Only you can do this. The agent opened it and handed it to you."}{" "}
            <button type="button" onClick={() => handoffs.dismiss(props.capability)}>
              Dismiss
            </button>
          </p>
        )}
      </Show>
      {props.children}
    </section>
  )
}
