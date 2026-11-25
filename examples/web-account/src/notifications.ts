import { digests, type Notifications } from "@route-sdk-examples/account"
import { runCapability } from "@route-sdk/web"
import { $, onAction, showStatus, type CheckedElement, type ValueElement } from "./ui.ts"

export function setUpNotifications(): void {
  const surface = $("route-surface[surface='notifications-panel']")
  const securityAlerts = $("#security-alerts") as CheckedElement
  const productUpdates = $("#product-updates") as CheckedElement
  const digest = $("#digest") as ValueElement<string | null>
  const status = $("#notifications-status")

  const show = (values: Partial<Notifications>) => {
    if (values.securityAlerts !== undefined) securityAlerts.checked = values.securityAlerts
    if (values.productUpdates !== undefined) productUpdates.checked = values.productUpdates
    if (values.digest !== undefined) digest.value = values.digest
  }

  // Loaded once up front, so a handed-off draft below always lands on top of the current values.
  void runCapability("account.notifications", {}, { kind: "query" }).then(
    (result) => result.status === "ok" && show(result.output as Notifications),
  )

  // <route-surface capability> hands over the agent's proposal when it opens. Untrusted: keep known fields only.
  surface.addEventListener("route-draft", (event) => {
    const { draft } = event.detail
    show({
      ...(typeof draft.securityAlerts === "boolean" ? { securityAlerts: draft.securityAlerts } : {}),
      ...(typeof draft.productUpdates === "boolean" ? { productUpdates: draft.productUpdates } : {}),
      ...(digests.some((d) => d.value === draft.digest) ? { digest: draft.digest as Notifications["digest"] } : {}),
    })
    showStatus(status, "Your agent filled this in. Check it, then save.")
  })

  onAction($("#notifications-save"), async (source) => {
    showStatus(status)
    const values = {
      securityAlerts: securityAlerts.checked,
      productUpdates: productUpdates.checked,
      digest: digest.value,
    }
    const result = await runCapability("account.update-notifications", values, { source })
    if (result.status === "ok") showStatus(status, "Saved.")
    else if (result.status === "handoff")
      showStatus(status, "Your agent can't save this for you. Check it and press Save.")
    else showStatus(status, result.error.message, "error")
  })
}
