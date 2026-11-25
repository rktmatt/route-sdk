import { createSignal } from "solid-js"

// A router small enough to read: the example needs four paths and client-side navigation.
const [path, setPath] = createSignal(location.pathname)
window.addEventListener("popstate", () => setPath(location.pathname))

export { path }

export function navigate(href: string): void {
  history.pushState(null, "", href)
  setPath(location.pathname)
}

export function link(event: MouseEvent & { currentTarget: HTMLAnchorElement }): void {
  event.preventDefault()
  navigate(event.currentTarget.getAttribute("href")!)
}
