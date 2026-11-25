<script lang="ts">
  import { useCapability } from "@route-sdk/svelte"
  import { Button, type ButtonActionDetails } from "@ui-sdk/svelte/button"
  import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/svelte/field"
  import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/svelte/password-input"

  type Name = "current" | "next" | "confirmation"
  const fields: { name: Name; label: string; autocomplete: "current-password" | "new-password"; description?: string }[] = [
    { name: "current", label: "Current password", autocomplete: "current-password" },
    { name: "next", label: "New password", autocomplete: "new-password", description: "At least 12 characters." },
    { name: "confirmation", label: "Confirm password", autocomplete: "new-password" },
  ]

  const { run } = useCapability("account.change-password")
  let values = $state<Record<Name, string>>({ current: "", next: "", confirmation: "" })
  let errors = $state<Partial<Record<Name, string>>>({})
  let status = $state<{ tone?: "error"; text: string }>()

  // The user owns this form: an agent may open it but not fill it.
  function onValueChange(name: Name, value: string, details: { source: string; cancel(): void }) {
    if (details.source === "agent") return details.cancel()
    values[name] = value
  }

  async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
    errors = {}
    status = undefined
    if (values.next !== values.confirmation) return (errors = { confirmation: "The passwords don't match." })

    const result = await run({ current: values.current, next: values.next }, { source })
    if (result.status === "ok") {
      values = { current: "", next: "", confirmation: "" }
      status = { text: "Password changed." }
    } else if (result.status === "handoff") {
      status = { text: "Your agent can't submit this for you. Fill it in and press Change password yourself." }
    } else if (result.error.issues?.length) {
      errors = Object.fromEntries(result.error.issues.map((issue) => [issue.path?.[0], issue.message]))
    } else {
      status = { tone: "error", text: result.error.message }
    }
  }
</script>

<form class="form" novalidate onsubmit={(event) => event.preventDefault()}>
  {#each fields as field (field.name)}
    <Field name={field.name} invalid={!!errors[field.name]}>
      <FieldLabel>{field.label}</FieldLabel>
      <PasswordInput
        value={values[field.name]}
        autoComplete={field.autocomplete}
        required
        onValueChange={(value, details) => onValueChange(field.name, value, details)}
      >
        <PasswordInputControl />
        <PasswordInputToggle aria-label={`Show ${field.label.toLowerCase()}`}>
          {#snippet children(state)}{state.visible ? "Hide" : "Show"}{/snippet}
        </PasswordInputToggle>
      </PasswordInput>
      {#if field.description}<FieldDescription>{field.description}</FieldDescription>{/if}
      {#if errors[field.name]}<FieldError match>{errors[field.name]}</FieldError>{/if}
    </Field>
  {/each}
  <Button onclick={submit} pendingAnnouncement="Changing password">Change password</Button>
  {#if status}<p role="status" class="status" data-tone={status.tone}>{status.text}</p>{/if}
</form>
