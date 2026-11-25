import { timezones, type Profile } from "@route-sdk-examples/account"
import { useCapability, useRouteEvent } from "@route-sdk/solid"
import { Button, type ButtonActionDetails } from "@ui-sdk/solid/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/solid/field"
import { Input } from "@ui-sdk/solid/input"
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/solid/segmented-control"
import { createSignal, For, onSettled, Show } from "solid-js"

export function ProfileForm() {
  const load = useCapability("account.profile", "query")
  const save = useCapability("account.update-profile")
  const [email, setEmail] = createSignal("")
  const [name, setName] = createSignal("")
  const [timezone, setTimezone] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string>()
  const [status, setStatus] = createSignal<string>()

  const show = (profile: Profile) => {
    setEmail(profile.email)
    setName(profile.name)
    setTimezone(profile.timezone)
  }

  onSettled(() => {
    void load.run({}).then((result) => result.status === "ok" && show(result.output as Profile))
  })

  // An agent can update the profile without this page: keep it in sync when that happens.
  useRouteEvent((event) => {
    if (event.type === "action.completed" && event.capability === "account.update-profile" && event.actor === "agent") {
      show(event.output as Profile)
      setStatus("Updated by your agent.")
    }
  })

  async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
    setError(undefined)
    setStatus(undefined)
    const result = await save.run({ name: name(), timezone: timezone() ?? undefined }, { source })
    if (result.status === "ok") {
      show(result.output as Profile)
      setStatus("Saved.")
    } else if (result.status === "error") {
      setError(result.error.issues?.[0]?.message ?? result.error.message)
    }
  }

  return (
    <form class="form" novalidate onSubmit={(event) => event.preventDefault()}>
      <Field name="name" invalid={!!error()}>
        <FieldLabel>Display name</FieldLabel>
        <Input value={name()} onValueChange={(value) => setName(value)} />
        <Show when={error()}>{(message) => <FieldError match>{message()}</FieldError>}</Show>
      </Field>
      <Field name="email">
        <FieldLabel>Email</FieldLabel>
        <Input value={email()} readonly />
        <FieldDescription>Contact support to change your email.</FieldDescription>
      </Field>
      <Field name="timezone">
        <FieldLabel>Timezone</FieldLabel>
        <SegmentedControl value={timezone()} onValueChange={(value) => setTimezone(value)}>
          <SegmentedControlIndicator />
          <For each={timezones}>
            {(zone) => <SegmentedControlItem value={zone.value}>{zone.label}</SegmentedControlItem>}
          </For>
        </SegmentedControl>
      </Field>
      <Button onClick={submit}>Save profile</Button>
      <Show when={status()}>
        {(text) => (
          <p role="status" class="status">
            {text()}
          </p>
        )}
      </Show>
    </form>
  )
}
