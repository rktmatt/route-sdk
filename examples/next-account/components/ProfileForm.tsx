"use client"

import type { Profile } from "@route-sdk-examples/account"
import { timezones } from "@route-sdk-examples/account"
import { useCapability, useRouteEvent } from "@route-sdk/next"
import { Button, type ButtonActionDetails } from "@ui-sdk/react/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from "@ui-sdk/react/segmented-control"
import { useEffect, useState } from "react"

export function ProfileForm() {
  const load = useCapability("account.profile", "query")
  const save = useCapability("account.update-profile")
  const [email, setEmail] = useState("")
  const [name, setName] = useState("")
  const [timezone, setTimezone] = useState<string | null>(null)
  const [error, setError] = useState<string>()
  const [status, setStatus] = useState<string>()

  const show = (profile: Profile) => {
    setEmail(profile.email)
    setName(profile.name)
    setTimezone(profile.timezone)
  }

  useEffect(() => {
    void load.run({}).then((result) => result.status === "ok" && show(result.output as Profile))
  }, [load.run])

  // An agent can update the profile without this page: keep it in sync when that happens.
  useRouteEvent((event) => {
    if (event.type === "action.completed" && event.capability === "account.update-profile" && event.actor === "agent") {
      show(event.output as Profile)
      setStatus("Updated by your agent.")
    }
  })

  async function submit(_event: unknown, { source }: ButtonActionDetails) {
    setError(undefined)
    setStatus(undefined)
    const result = await save.run({ name, timezone: timezone ?? undefined }, { source })
    if (result.status === "ok") {
      show(result.output as Profile)
      setStatus("Saved.")
    } else if (result.status === "error") {
      setError(result.error.issues?.[0]?.message ?? result.error.message)
    }
  }

  return (
    <form className="form" noValidate onSubmit={(event) => event.preventDefault()}>
      <Field name="name" invalid={!!error}>
        <FieldLabel>Display name</FieldLabel>
        <Input value={name} onValueChange={setName} />
        {error && <FieldError match>{error}</FieldError>}
      </Field>
      <Field name="email">
        <FieldLabel>Email</FieldLabel>
        <Input value={email} readOnly />
        <FieldDescription>Contact support to change your email.</FieldDescription>
      </Field>
      <Field name="timezone">
        <FieldLabel>Timezone</FieldLabel>
        <SegmentedControl value={timezone} onValueChange={setTimezone}>
          <SegmentedControlIndicator />
          {timezones.map((zone) => (
            <SegmentedControlItem key={zone.value} value={zone.value}>
              {zone.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </Field>
      <Button onClick={submit}>Save profile</Button>
      {status && (
        <p role="status" className="status">
          {status}
        </p>
      )}
    </form>
  )
}
