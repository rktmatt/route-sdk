"use client"

import { useCapability } from "@route-sdk/next"
import { Button, type ButtonActionDetails } from "@ui-sdk/react/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/react/password-input"
import { useState } from "react"

type Name = "current" | "next" | "confirmation"
const fields: { name: Name; label: string; autoComplete: string; description?: string }[] = [
  { name: "current", label: "Current password", autoComplete: "current-password" },
  { name: "next", label: "New password", autoComplete: "new-password", description: "At least 12 characters." },
  { name: "confirmation", label: "Confirm password", autoComplete: "new-password" },
]
const empty: Record<Name, string> = { current: "", next: "", confirmation: "" }

export function PasswordForm() {
  const { run } = useCapability("account.change-password")
  const [values, setValues] = useState(empty)
  const [errors, setErrors] = useState<Partial<Record<Name, string>>>({})
  const [status, setStatus] = useState<{ tone?: "error"; text: string }>()

  async function submit(_event: unknown, { source }: ButtonActionDetails) {
    setErrors({})
    setStatus(undefined)
    if (values.next !== values.confirmation) return setErrors({ confirmation: "The passwords don't match." })

    const result = await run({ current: values.current, next: values.next }, { source })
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
    <form className="form" noValidate onSubmit={(event) => event.preventDefault()}>
      {fields.map((field) => (
        <Field key={field.name} name={field.name} invalid={!!errors[field.name]}>
          <FieldLabel>{field.label}</FieldLabel>
          <PasswordInput
            value={values[field.name]}
            autoComplete={field.autoComplete}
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
          {field.description && <FieldDescription>{field.description}</FieldDescription>}
          {errors[field.name] && <FieldError match>{errors[field.name]}</FieldError>}
        </Field>
      ))}
      <Button onClick={submit} pendingAnnouncement="Changing password">
        Change password
      </Button>
      {status && (
        <p role="status" className="status" data-tone={status.tone}>
          {status.text}
        </p>
      )}
    </form>
  )
}
