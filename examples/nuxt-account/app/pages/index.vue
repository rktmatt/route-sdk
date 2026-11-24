<script setup lang="ts">
import type { RouteEvent } from "@route-sdk/client"
import { onMounted, onUnmounted, ref } from "vue"

// Deliberately no links to settings: an agent finds them through capabilities, not navigation.
const { run } = useCapability("account.profile", "query")
const name = ref<string>()
let stop: (() => void) | undefined
onMounted(async () => {
  stop = useRouteAgent().onEvent((event: RouteEvent) => {
    if (event.type === "action.completed" && event.capability === "account.update-profile") {
      name.value = (event.output as { name: string }).name
    }
  })
  const result = await run({})
  if (result.status === "ok") name.value = (result.output as { name: string }).name
})
onUnmounted(() => stop?.())
</script>

<template>
  <UContainer class="py-10">
    <h1 class="text-2xl font-semibold">Welcome back{{ name ? `, ${name}` : "" }}</h1>
    <p class="mt-2 text-muted">Acme account. Nothing to review today.</p>
    <div class="mt-8 grid gap-4 sm:grid-cols-3">
      <div class="rounded-lg border border-default p-4">
        <p class="text-sm text-muted">Plan</p>
        <p class="mt-1 font-medium">Pro, renews 1 Jan</p>
      </div>
      <div class="rounded-lg border border-default p-4">
        <p class="text-sm text-muted">Storage</p>
        <p class="mt-1 font-medium">12.4 of 50 GB</p>
      </div>
      <div class="rounded-lg border border-default p-4">
        <p class="text-sm text-muted">Last sign-in</p>
        <p class="mt-1 font-medium">Today, from Paris</p>
      </div>
    </div>
  </UContainer>
</template>
