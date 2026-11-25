<script lang="ts">
  import { digests, type Notifications } from "@route-sdk-examples/account"
  import { useCapability, useHandoffDraft } from "@route-sdk/svelte"
  import { Button, type ButtonActionDetails } from "@ui-sdk/svelte/button"
  import { Field, FieldDescription, FieldLabel } from "@ui-sdk/svelte/field"
  import {
    SegmentedControl,
    SegmentedControlIndicator,
    SegmentedControlItem,
  } from "@ui-sdk/svelte/segmented-control"
  import { Switch, SwitchThumb } from "@ui-sdk/svelte/switch"

  const load = useCapability("account.notifications", "query")
  const save = useCapability("account.update-notifications")
  let values = $state<Notifications>({ securityAlerts: true, productUpdates: false, digest: "weekly" })
  let status = $state<{ tone?: "error"; text: string }>()

  async function refresh() {
    const result = await load.run({})
    if (result.status === "ok") values = result.output as Notifications
  }

  // The agent's proposal lands after the current values load, so it isn't overwritten. Untrusted: keep known fields only.
  useHandoffDraft(
    "account.update-notifications",
    (draft) => {
      if (typeof draft.securityAlerts === "boolean") values.securityAlerts = draft.securityAlerts
      if (typeof draft.productUpdates === "boolean") values.productUpdates = draft.productUpdates
      if (digests.some((d) => d.value === draft.digest)) values.digest = draft.digest as Notifications["digest"]
      status = { text: "Your agent filled this in. Check it, then save." }
    },
    { after: refresh },
  )

  async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
    status = undefined
    const result = await save.run($state.snapshot(values), { source })
    if (result.status === "ok") status = { text: "Saved." }
    else if (result.status === "handoff") status = { text: "Your agent can't save this for you. Check it and press Save." }
    else status = { tone: "error", text: result.error.message }
  }
</script>

<form class="form" novalidate onsubmit={(event) => event.preventDefault()}>
  <Field name="securityAlerts" class="row">
    <FieldLabel>Security alerts</FieldLabel>
    <Switch checked={values.securityAlerts} onCheckedChange={(checked) => (values.securityAlerts = checked)}>
      <SwitchThumb />
    </Switch>
  </Field>
  <Field name="productUpdates" class="row">
    <FieldLabel>Product updates</FieldLabel>
    <Switch checked={values.productUpdates} onCheckedChange={(checked) => (values.productUpdates = checked)}>
      <SwitchThumb />
    </Switch>
  </Field>
  <Field name="digest">
    <FieldLabel>Activity digest</FieldLabel>
    <SegmentedControl
      value={values.digest}
      onValueChange={(digest) => digest && (values.digest = digest as Notifications["digest"])}
    >
      <SegmentedControlIndicator />
      {#each digests as digest (digest.value)}
        <SegmentedControlItem value={digest.value}>{digest.label}</SegmentedControlItem>
      {/each}
    </SegmentedControl>
    <FieldDescription>A summary of what happened on your account.</FieldDescription>
  </Field>
  <Button onclick={submit}>Save notifications</Button>
  {#if status}<p role="status" class="status" data-tone={status.tone}>{status.text}</p>{/if}
</form>
