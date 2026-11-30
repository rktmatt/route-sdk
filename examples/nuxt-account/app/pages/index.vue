<script setup lang="ts">
import { useCapability } from "@route-sdk/vue"
import { computed } from "vue"

// Deliberately no links to settings: an agent finds them through capabilities, not navigation.
// Live: the server pushes the profile again whenever anyone updates it, the agent included.
const { result } = useCapability("account.profile", "query", { live: true })
const name = computed(() =>
  result.value?.status === "ok" ? (result.value.output as { name: string }).name : undefined,
)
</script>

<template>
  <UiContainer class="py-10">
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
  </UiContainer>
</template>
