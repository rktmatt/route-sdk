import { createElement, useSyncExternalStore, type ReactNode } from "react"

// A router small enough to read: the example needs four paths and client-side navigation.
const listeners = new Set<() => void>()

export function navigate(href: string): void {
  history.pushState(null, "", href)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener("popstate", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("popstate", listener)
  }
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, () => location.pathname)
}

export function Link({ href, children }: { href: string; children: ReactNode }) {
  return createElement(
    "a",
    {
      href,
      onClick: (event: MouseEvent) => {
        event.preventDefault()
        navigate(href)
      },
    },
    children,
  )
}
