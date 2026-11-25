// The few UI SDK element shapes this example touches. See @ui-sdk/web's docs for the full API.
export type ValueElement<T = string> = HTMLElement & { value: T }
export type CheckedElement = HTMLElement & { checked: boolean }
export interface ChangeDetail<T> {
  value: T
  source: string
}
interface ActionDetail {
  source: string
  waitUntil(promise: Promise<unknown>): void
}

/** An element index.html is known to have. */
export function $(selector: string, root: ParentNode = document): HTMLElement {
  const element = root.querySelector<HTMLElement>(selector)
  if (!element) throw new Error(`index.html has no ${selector}.`)
  return element
}

/** Run `handler` when a <ui-button> is pressed, keeping it pending until the handler settles. */
export function onAction(button: HTMLElement, handler: (source: string) => Promise<unknown>): void {
  button.addEventListener("action", (event) => {
    const detail = (event as CustomEvent<ActionDetail>).detail
    detail.waitUntil(handler(detail.source))
  })
}

export function showStatus(element: HTMLElement, text = "", tone?: "error"): void {
  element.textContent = text
  if (tone) element.dataset.tone = tone
  else delete element.dataset.tone
}
