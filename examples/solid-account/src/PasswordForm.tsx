import { useCapability } from "@route-sdk/solid"
import { Button, type ButtonActionDetails } from "@ui-sdk/solid/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/solid/field"
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/solid/password-input"
import { createSignal, For, Show } from "solid-js"

type Name = "current" | "next" | "confirmation"
const fields: { name: Name; label: string; autocomplete: string; description?: string }[] = [
  { name: "current", label: "Current password", autocomplete: "current-password" },
  { name: "next", label: "New password", autocomplete: "new-password", description: "At least 12 characters." },
  { name: "confirmation", label: "Confirm password", autocomplete: "new-password" },
]
const empty: Record<Name, string> = { current: "", next: "", confirmation: "" }

export function PasswordForm() {
  const { run } = useCapability("account.change-password")
  const [values, setValues] = createSignal(empty)
  const [errors, setErrors] = createSignal<Partial<Record<Name, string>>>({})
  const [status, setStatus] = createSignal<{ tone?: "error"; text: string }>()

  async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
    setErrors({})
    setStatus(undefined)
    if (values().next !== values().confirmation) {
      setErrors({ confirmation: "The passwords don't match." })
      return
    }

    const result = await run({ current: values().current, next: values().next }, { source })
    if (result.status === "ok") {
      setValues(empty)
      setStatus({ text: "Password changed." })
    } else if (result.status === "handoff") {
      setStatus({ text: "Your agent can't submit this for you. Fill it in and press Change password yourself." })
    } else if (result.error.issues?.length) {
      setErrors(Object.fromEntries(result.error.issues.map((issue) => [issue.path?.[0], issue.message])))
    } else {
      setStatus({ tone: "error", text: result.error.message })
    }
  }

  return (
    <form class="form" novalidate onSubmit={(event) => event.preventDefault()}>
      <For each={fields}>
        {(field) => (
          <Field name={field.name} invalid={!!errors()[field.name]}>
            <FieldLabel>{field.label}</FieldLabel>
            <PasswordInput
              value={values()[field.name]}
              autoComplete={field.autocomplete}
              required
              onValueChange={(value, details) => {
                // The user owns this form: an agent may open it but not fill it.
                if (details.source === "agent") return details.cancel()
                setValues((current) => ({ ...current, [field.name]: value }))
              }}
            >
              <PasswordInputControl />
              <PasswordInputToggle aria-label={`Show ${field.label.toLowerCase()}`}>
                {(state: { visible: boolean }) => (state.visible ? "Hide" : "Show")}
              </PasswordInputToggle>
            </PasswordInput>
            <Show when={field.description}>{(text) => <FieldDescription>{text()}</FieldDescription>}</Show>
            <Show when={errors()[field.name]}>{(message) => <FieldError match>{message()}</FieldError>}</Show>
          </Field>
        )}
      </For>
      <Button onClick={submit} pendingAnnouncement="Changing password">
        Change password
      </Button>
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
