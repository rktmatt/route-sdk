<script setup lang="ts">
import type { RouteEvent } from "@route-sdk/client"
import { useCapability, useRouteAgent } from "@route-sdk/vue"
import { Button, type ButtonActionDetails } from "@ui-sdk/vue/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/vue/field"
import { Input } from "@ui-sdk/vue/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ui-sdk/vue/select"
import { onMounted, onUnmounted, ref } from "vue"

interface Profile {
  name: string
  email: string
  timezone: string
}

const timezones = [
  { value: "Europe/Paris", label: "Paris (CET)" },
  { value: "Europe/London", label: "London (GMT)" },
  { value: "America/New_York", label: "New York (ET)" },
  { value: "America/Los_Angeles", label: "Los Angeles (PT)" },
  { value: "Asia/Tokyo", label: "Tokyo (JST)" },
]

const profile = ref<Profile>()
const name = ref("")
const timezone = ref<string | null>(null)
const error = ref<string>()
const status = ref<string>()
const load = useCapability("account.profile", "query")
const save = useCapability("account.update-profile")
const agent = useRouteAgent()

function show(next: Profile) {
  profile.value = next
  name.value = next.name
  timezone.value = next.timezone
}

async function refresh() {
  const result = await load.run({})
  if (result.status === "ok") show(result.output as Profile)
}

// An agent can update the profile without this page: keep it in sync when that happens.
let stop: (() => void) | undefined
onMounted(() => {
  refresh()
  stop = agent.onEvent((event: RouteEvent) => {
    if (event.type === "action.completed" && event.capability === "account.update-profile" && event.actor === "agent") {
      show(event.output as Profile)
      status.value = "Updated by your agent."
    }
  })
})
onUnmounted(() => stop?.())

async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
  error.value = undefined
  status.value = undefined
  const result = await save.run({ name: name.value, timezone: timezone.value ?? undefined }, { source })
  if (result.status === "ok") {
    show(result.output as Profile)
    status.value = "Saved."
  } else if (result.status === "error") {
    error.value = result.error.issues?.[0]?.message ?? result.error.message
  }
}
</script>

<template>
  <form class="flex max-w-md flex-col gap-5" novalidate @submit.prevent>
    <Field name="name" :invalid="error ? true : undefined" class="flex flex-col gap-1.5">
      <FieldLabel class="text-sm font-medium">Display name</FieldLabel>
      <Input
        v-model:value="name"
        class="rounded-md border border-default bg-default px-3 py-2 outline-none focus:ring-2 focus:ring-primary"
      />
      <FieldError v-if="error" match class="text-xs text-error">{{ error }}</FieldError>
    </Field>

    <Field name="email" class="flex flex-col gap-1.5">
      <FieldLabel class="text-sm font-medium">Email</FieldLabel>
      <Input
        :value="profile?.email ?? ''"
        readonly
        class="rounded-md border border-default bg-muted px-3 py-2 text-muted"
      />
      <FieldDescription class="text-xs text-muted">Contact support to change your email.</FieldDescription>
    </Field>

    <Field name="timezone" class="flex flex-col gap-1.5">
      <FieldLabel class="text-sm font-medium">Timezone</FieldLabel>
      <Select v-model:value="timezone" :items="timezones">
        <SelectTrigger class="flex items-center justify-between rounded-md border border-default bg-default px-3 py-2">
          <SelectValue />
        </SelectTrigger>
        <SelectContent class="z-50 rounded-md border border-default bg-default p-1 shadow-md">
          <SelectItem
            v-for="zone in timezones"
            :key="zone.value"
            :value="zone.value"
            class="cursor-default rounded px-2 py-1 data-highlighted:bg-elevated"
          >
            {{ zone.label }}
          </SelectItem>
        </SelectContent>
      </Select>
    </Field>

    <Button
      class="self-start rounded-md bg-primary px-4 py-2 text-sm font-medium text-inverted data-pending:opacity-60"
      @click="submit"
    >
      Save profile
    </Button>
    <p v-if="status" role="status" class="text-sm text-success">{{ status }}</p>
  </form>
</template>
