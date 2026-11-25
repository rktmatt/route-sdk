<script setup lang="ts">
import { useCapability, useHandoffDraft } from "@route-sdk/vue"
import { Button, type ButtonActionDetails } from "@ui-sdk/vue/button"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/vue/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ui-sdk/vue/select"
import { Switch, SwitchThumb } from "@ui-sdk/vue/switch"
import { ref } from "vue"

type Digest = "daily" | "weekly" | "never"
const digests = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "never", label: "Never" },
]

const securityAlerts = ref(true)
const productUpdates = ref(false)
const digest = ref<Digest | null>("weekly")
const status = ref<string>()
const load = useCapability("account.notifications", "query")
const save = useCapability("account.update-notifications")

const isDigest = (value: unknown): value is Digest => digests.some((d) => d.value === value)

async function refresh() {
  const result = await load.run({})
  if (result.status !== "ok") return
  const current = result.output as { securityAlerts: boolean; productUpdates: boolean; digest: Digest }
  securityAlerts.value = current.securityAlerts
  productUpdates.value = current.productUpdates
  digest.value = current.digest
}

// What the agent asked for when it was handed off: shown for the user to check and save.
useHandoffDraft(
  "account.update-notifications",
  (draft) => {
    if (typeof draft.securityAlerts === "boolean") securityAlerts.value = draft.securityAlerts
    if (typeof draft.productUpdates === "boolean") productUpdates.value = draft.productUpdates
    if (isDigest(draft.digest)) digest.value = draft.digest
  },
  { after: refresh },
)

const switches = [
  { label: "Security alerts", description: "New sign-ins and password changes.", model: securityAlerts },
  { label: "Product updates", description: "New features, at most once a month.", model: productUpdates },
]

async function submit(_event: MouseEvent, { source }: ButtonActionDetails) {
  status.value = undefined
  const result = await save.run(
    { securityAlerts: securityAlerts.value, productUpdates: productUpdates.value, digest: digest.value ?? "never" },
    { source },
  )
  status.value =
    result.status === "ok"
      ? "Preferences saved."
      : result.status === "handoff"
        ? "Only you can save this."
        : result.error.message
}
</script>

<template>
  <form class="flex max-w-md flex-col gap-5" novalidate @submit.prevent>
    <Field v-for="item in switches" :key="item.label" class="flex items-center justify-between gap-4">
      <div>
        <FieldLabel class="text-sm font-medium">{{ item.label }}</FieldLabel>
        <FieldDescription class="text-xs text-muted">{{ item.description }}</FieldDescription>
      </div>
      <Switch
        v-model:checked="item.model.value"
        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full bg-accented transition-colors data-checked:bg-primary"
      >
        <SwitchThumb
          class="block size-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-checked:translate-x-5.5"
        />
      </Switch>
    </Field>

    <Field name="digest" class="flex flex-col gap-1.5">
      <FieldLabel class="text-sm font-medium">Activity digest</FieldLabel>
      <Select v-model:value="digest" :items="digests">
        <SelectTrigger class="flex items-center justify-between rounded-md border border-default bg-default px-3 py-2">
          <SelectValue />
        </SelectTrigger>
        <SelectContent class="z-50 rounded-md border border-default bg-default p-1 shadow-md">
          <SelectItem
            v-for="d in digests"
            :key="d.value"
            :value="d.value"
            class="cursor-default rounded px-2 py-1 data-highlighted:bg-elevated"
          >
            {{ d.label }}
          </SelectItem>
        </SelectContent>
      </Select>
    </Field>

    <!-- UI SDK refuses an agent's press here: the agent prepares, the user saves. -->
    <Button
      data-agent-confirm="Saves the user's notification preferences"
      class="self-start rounded-md bg-primary px-4 py-2 text-sm font-medium text-inverted data-pending:opacity-60"
      @click="submit"
    >
      Save preferences
    </Button>
    <p v-if="status" role="status" class="text-sm">{{ status }}</p>
  </form>
</template>
