import { runCapability } from "@route-sdk/web"
import { $, onAction, showStatus, type ChangeDetail, type ValueElement } from "./ui.ts"

export function setUpPassword(): void {
  const form = $("#password")
  const input = (name: string) => form.querySelector<ValueElement>(`ui-field[name="${name}"] ui-password-input`)!
  const [current, next, confirmation] = [input("current"), input("next"), input("confirmation")]
  const status = $("#password-status")

  // The user owns this form: an agent may open it but not fill it.
  for (const field of [current, next, confirmation]) {
    field.addEventListener("valuechange", (event) => {
      if ((event as CustomEvent<ChangeDetail<string>>).detail.source === "agent") event.preventDefault()
    })
  }

  onAction($("#password-save"), async (source) => {
    showStatus(status)
    if (next.value !== confirmation.value) return showStatus(status, "The passwords don't match.", "error")

    const result = await runCapability(
      "account.change-password",
      { current: current.value, next: next.value },
      { source },
    )
    if (result.status === "ok") {
      for (const field of [current, next, confirmation]) field.value = ""
      showStatus(status, "Password changed.")
    } else if (result.status === "handoff") {
      showStatus(status, "Your agent can't submit this for you. Fill it in and press Change password yourself.")
    } else {
      showStatus(status, result.error.issues?.[0]?.message ?? result.error.message, "error")
    }
  })
}
