<script setup lang="ts">
import { useCapability } from "@route-sdk/vue"
import { Button, type ButtonActionDetails } from "@ui-sdk/vue/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/vue/field"
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/vue/password-input"
import { ref } from "vue"

type Name = "current" | "next" | "confirmation"

const values = ref<Record<Name, string>>({ current: "", next: "", confirmation: "" })
const errors = ref<Partial<Record<Name, string>>>({})
const status = ref<{ tone: "success" | "error" | "info"; text: string } | null>(null)
const { run } = useCapability("account.change-password")

const fields: { name: Name; label: string; autoComplete: string; description?: string }[] = [
  { name: "current", label: "Current password", autoComplete: "current-password" },
  { name: "next", label: "New password", autoComplete: "new-password", description: "At least 12 characters." },
  { name: "confirmation", label: "Confirm password", autoComplete: "new-password" },
]

// The user owns this form: an agent may open it but not fill it.
function onValueChange(name: Name, value: string, details: { source: string; cancel(): void }) {
  if (details.source === "agent") return details.cancel()
  values.value[name] = value
  errors.value[name] = undefined
  status.value = null
}

async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
  errors.value = {}
  status.value = null
  if (values.value.next !== values.value.confirmation) {
    errors.value.confirmation = "The passwords don't match."
    return
  }

  const result = await run({ current: values.value.current, next: values.value.next }, { source })

  if (result.status === "ok") {
    const { sessionsRevoked } = result.output as { sessionsRevoked: number }
    values.value = { current: "", next: "", confirmation: "" }
    status.value = { tone: "success", text: `Password changed. ${sessionsRevoked} other sessions were signed out.` }
  } else if (result.status === "handoff") {
    status.value = {
      tone: "info",
      text: "Your agent can't submit this for you. Fill it in and press Change password yourself.",
    }
  } else if (result.error.issues?.length) {
    for (const issue of result.error.issues) {
      const name = issue.path?.[0]
      if (name === "current" || name === "next") errors.value[name] = issue.message
    }
  } else {
    status.value = { tone: "error", text: result.error.message }
  }
}
</script>

<template>
  <form class="flex max-w-md flex-col gap-5" novalidate @submit.prevent>
    <Field
      v-for="field in fields"
      :key="field.name"
      :name="field.name"
      :invalid="errors[field.name] ? true : undefined"
      class="flex flex-col gap-1.5"
    >
      <FieldLabel class="text-sm font-medium">{{ field.label }}</FieldLabel>
      <PasswordInput
        :value="values[field.name]"
        :auto-complete="field.autoComplete"
        required
        class="flex items-center rounded-md border border-default bg-default focus-within:ring-2 focus-within:ring-primary"
        @value-change="
          (value: string, details: { source: string; cancel(): void }) => onValueChange(field.name, value, details)
        "
      >
        <PasswordInputControl class="min-w-0 flex-1 bg-transparent px-3 py-2 outline-none" />
        <PasswordInputToggle
          v-slot="{ state }"
          :aria-label="`Show ${field.label.toLowerCase()}`"
          class="px-3 text-sm text-muted hover:text-default"
        >
          {{ state.visible ? "Hide" : "Show" }}
        </PasswordInputToggle>
      </PasswordInput>
      <FieldDescription v-if="field.description" class="text-xs text-muted">{{ field.description }}</FieldDescription>
      <FieldError v-if="errors[field.name]" match class="text-xs text-error">{{ errors[field.name] }}</FieldError>
    </Field>

    <Button
      class="self-start rounded-md bg-primary px-4 py-2 text-sm font-medium text-inverted data-pending:opacity-60"
      pending-announcement="Changing password"
      @click="submit"
    >
      Change password
    </Button>

    <p
      v-if="status"
      role="status"
      :class="{ success: 'text-success', error: 'text-error', info: 'text-muted' }[status.tone]"
      class="text-sm"
    >
      {{ status.text }}
    </p>
  </form>
</template>
