<script lang="ts">
  import { timezones, type Profile } from "@route-sdk-examples/account"
  import { useCapability, useRouteEvent } from "@route-sdk/svelte"
  import { Button, type ButtonActionDetails } from "@ui-sdk/svelte/button"
  import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/svelte/field"
  import { Input } from "@ui-sdk/svelte/input"
  import {
    SegmentedControl,
    SegmentedControlIndicator,
    SegmentedControlItem,
  } from "@ui-sdk/svelte/segmented-control"
  import { onMount } from "svelte"

  const load = useCapability("account.profile", "query")
  const save = useCapability("account.update-profile")
  let email = $state("")
  let name = $state("")
  let timezone = $state<string | null>(null)
  let error = $state<string>()
  let status = $state<string>()

  function show(profile: Profile) {
    email = profile.email
    name = profile.name
    timezone = profile.timezone
  }

  onMount(async () => {
    const result = await load.run({})
    if (result.status === "ok") show(result.output as Profile)
  })

  // An agent can update the profile without this page: keep it in sync when that happens.
  useRouteEvent((event) => {
    if (event.type === "action.completed" && event.capability === "account.update-profile" && event.actor === "agent") {
      show(event.output as Profile)
      status = "Updated by your agent."
    }
  })

  async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
    error = undefined
    status = undefined
    const result = await save.run({ name, timezone: timezone ?? undefined }, { source })
    if (result.status === "ok") {
      show(result.output as Profile)
      status = "Saved."
    } else if (result.status === "error") {
      error = result.error.issues?.[0]?.message ?? result.error.message
    }
  }
</script>

<form class="form" novalidate onsubmit={(event) => event.preventDefault()}>
  <Field name="name" invalid={!!error}>
    <FieldLabel>Display name</FieldLabel>
    <Input value={name} onValueChange={(value) => (name = value)} />
    {#if error}<FieldError match>{error}</FieldError>{/if}
  </Field>
  <Field name="email">
    <FieldLabel>Email</FieldLabel>
    <Input value={email} readonly />
    <FieldDescription>Contact support to change your email.</FieldDescription>
  </Field>
  <Field name="timezone">
    <FieldLabel>Timezone</FieldLabel>
    <SegmentedControl value={timezone} onValueChange={(value) => (timezone = value)}>
      <SegmentedControlIndicator />
      {#each timezones as zone (zone.value)}
        <SegmentedControlItem value={zone.value}>{zone.label}</SegmentedControlItem>
      {/each}
    </SegmentedControl>
  </Field>
  <Button onclick={submit}>Save profile</Button>
  {#if status}<p role="status" class="status">{status}</p>{/if}
</form>
