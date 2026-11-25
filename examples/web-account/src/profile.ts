import type { Profile } from "@route-sdk-examples/account"
import { onRouteEvent, runCapability } from "@route-sdk/web"
import { $, onAction, showStatus, type ValueElement } from "./ui.ts"

export function setUpProfile(): void {
  const name = $("#profile-name") as ValueElement
  const email = $("#profile-email") as ValueElement
  const timezone = $("#profile-timezone") as ValueElement<string | null>
  const error = $("#profile-error")
  const field = $('#profile ui-field[name="name"]')
  const status = $("#profile-status")

  const show = (profile: Profile) => {
    name.value = profile.name
    email.value = profile.email
    timezone.value = profile.timezone
  }

  void runCapability("account.profile", {}, { kind: "query" }).then(
    (result) => result.status === "ok" && show(result.output as Profile),
  )

  // An agent can update the profile without this page: keep it in sync when that happens.
  onRouteEvent((event) => {
    if (event.type === "action.completed" && event.capability === "account.update-profile" && event.actor === "agent") {
      show(event.output as Profile)
      showStatus(status, "Updated by your agent.")
    }
  })

  onAction($("#profile-save"), async (source) => {
    field.removeAttribute("invalid")
    showStatus(status)
    const result = await runCapability(
      "account.update-profile",
      { name: name.value, timezone: timezone.value ?? undefined },
      { source },
    )
    if (result.status === "ok") {
      show(result.output as Profile)
      showStatus(status, "Saved.")
    } else if (result.status === "error") {
      error.textContent = result.error.issues?.[0]?.message ?? result.error.message
      field.setAttribute("invalid", "true")
    }
  })
}
