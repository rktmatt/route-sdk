import { digests, type Notifications } from "@route-sdk-examples/account"
import { useCapability, useHandoffDraft } from "@route-sdk/solid"
import { Button, type ButtonActionDetails } from "@ui-sdk/solid/button"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/solid/field"
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/solid/segmented-control"
import { Switch, SwitchThumb } from "@ui-sdk/solid/switch"
import { createSignal, For, Show } from "solid-js"

export function NotificationsForm() {
  const load = useCapability("account.notifications", "query")
  const save = useCapability("account.update-notifications")
  const [values, setValues] = createSignal<Notifications>({
    securityAlerts: true,
    productUpdates: false,
    digest: "weekly",
  })
  const [status, setStatus] = createSignal<{ tone?: "error"; text: string }>()
  const set = (patch: Partial<Notifications>) => setValues((current) => ({ ...current, ...patch }))

  async function refresh() {
    const result = await load.run({})
    if (result.status === "ok") setValues(() => result.output as Notifications)
  }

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

  async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
    setStatus(undefined)
    const result = await save.run(values(), { source })
    if (result.status === "ok") setStatus({ text: "Saved." })
    else if (result.status === "handoff")
      setStatus({ text: "Your agent can't save this for you. Check it and press Save." })
    else setStatus({ tone: "error", text: result.error.message })
  }

  return (
    <form class="form" novalidate onSubmit={(event) => event.preventDefault()}>
      <Field name="securityAlerts" class="row">
        <FieldLabel>Security alerts</FieldLabel>
        <Switch checked={values().securityAlerts} onCheckedChange={(securityAlerts) => set({ securityAlerts })}>
          <SwitchThumb />
        </Switch>
      </Field>
      <Field name="productUpdates" class="row">
        <FieldLabel>Product updates</FieldLabel>
        <Switch checked={values().productUpdates} onCheckedChange={(productUpdates) => set({ productUpdates })}>
          <SwitchThumb />
        </Switch>
      </Field>
      <Field name="digest">
        <FieldLabel>Activity digest</FieldLabel>
        <SegmentedControl
          value={values().digest}
          onValueChange={(digest) => digest && set({ digest: digest as Notifications["digest"] })}
        >
          <SegmentedControlIndicator />
          <For each={digests}>
            {(digest) => <SegmentedControlItem value={digest.value}>{digest.label}</SegmentedControlItem>}
          </For>
        </SegmentedControl>
        <FieldDescription>A summary of what happened on your account.</FieldDescription>
      </Field>
      <Button onClick={submit}>Save notifications</Button>
      <Show when={status()}>
        {(current) => (
          <p role="status" class="status" data-tone={current().tone}>
            {current().text}
          </p>
        )}
      </Show>
    </form>
  )
}
