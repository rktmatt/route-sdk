"use client"

import type { Notifications } from "@route-sdk-examples/account"
import { digests } from "@route-sdk-examples/account"
import { useCapability, useHandoffDraft } from "@route-sdk/next"
import { Button, type ButtonActionDetails } from "@ui-sdk/react/button"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { Switch, SwitchThumb } from "@ui-sdk/react/switch"
import { useCallback, useState } from "react"

export function NotificationsForm() {
  const load = useCapability("account.notifications", "query")
  const save = useCapability("account.update-notifications")
  const [values, setValues] = useState<Notifications>({ securityAlerts: true, productUpdates: false, digest: "weekly" })
  const [status, setStatus] = useState<{ tone?: "error"; text: string }>()
  const set = (patch: Partial<Notifications>) => setValues((current) => ({ ...current, ...patch }))

  const refresh = useCallback(async () => {
    const result = await load.run({})
    if (result.status === "ok") setValues(result.output as Notifications)
  }, [load.run])

  // The agent's proposal lands after the current values load, so it isn't overwritten. Untrusted: keep known fields only.
  useHandoffDraft(
    "account.update-notifications",
    (draft) => {
      const patch: Partial<Notifications> = {}
      if (typeof draft.securityAlerts === "boolean") patch.securityAlerts = draft.securityAlerts
      if (typeof draft.productUpdates === "boolean") patch.productUpdates = draft.productUpdates
      if (digests.some((d) => d.value === draft.digest)) patch.digest = draft.digest as Notifications["digest"]
      set(patch)
      setStatus({ text: "Your agent filled this in. Check it, then save." })
    },
    { after: refresh },
  )

  async function submit(_event: unknown, { source }: ButtonActionDetails) {
    setStatus(undefined)
    const result = await save.run(values, { source })
    if (result.status === "ok") setStatus({ text: "Saved." })
    else if (result.status === "handoff")
      setStatus({ text: "Your agent can't save this for you. Check it and press Save." })
    else setStatus({ tone: "error", text: result.error.message })
  }

  return (
    <form className="form" noValidate onSubmit={(event) => event.preventDefault()}>
      <Field name="securityAlerts" className="row">
        <FieldLabel>Security alerts</FieldLabel>
        <Switch checked={values.securityAlerts} onCheckedChange={(securityAlerts) => set({ securityAlerts })}>
          <SwitchThumb />
        </Switch>
      </Field>
      <Field name="productUpdates" className="row">
        <FieldLabel>Product updates</FieldLabel>
        <Switch checked={values.productUpdates} onCheckedChange={(productUpdates) => set({ productUpdates })}>
          <SwitchThumb />
        </Switch>
      </Field>
      <Field name="digest">
        <FieldLabel>Activity digest</FieldLabel>
        <SegmentedControl
          value={values.digest}
          onValueChange={(digest) => digest && set({ digest: digest as Notifications["digest"] })}
        >
          <SegmentedControlIndicator />
          {digests.map((digest) => (
            <SegmentedControlItem key={digest.value} value={digest.value}>
              {digest.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <FieldDescription>A summary of what happened on your account.</FieldDescription>
      </Field>
      <Button onClick={submit}>Save notifications</Button>
      {status && (
        <p role="status" className="status" data-tone={status.tone}>
          {status.text}
        </p>
      )}
    </form>
  )
}
