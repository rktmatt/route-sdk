// The few UI SDK element shapes this example touches. See @ui-sdk/web's docs for the full API.
export type ValueElement<T = string> = HTMLElement & { value: T }
export type CheckedElement = HTMLElement & { checked: boolean }
export interface ChangeDetail<T> {
  value: T
  source: string
}
export interface ActionDetail {
  source: string
  waitUntil(promise: Promise<unknown>): void
}

export const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!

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
