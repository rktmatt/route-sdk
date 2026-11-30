<script setup lang="ts">
import { useRouteRuntime } from "@route-sdk/vue"
import type { GrantView } from "@route-sdk/client"

const runtime = useRouteRuntime()
const grants = ref<GrantView[]>([])
const failed = ref(false)

async function load() {
  try {
    grants.value = await runtime.grants.list()
    failed.value = false
  } catch {
    failed.value = true
  }
}

async function revoke(id: string) {
  await runtime.grants.revoke(id)
  await load()
}

const expires = (iso: string) => new Date(iso).toLocaleString()

onMounted(() => {
  void load()
  // Refresh when the person approves an agent in this tab.
  const stop = runtime.agent.onEvent((event) => {
    if (event.type === "grant.approved") void load()
  })
  onBeforeUnmount(stop)
})
</script>

<template>
  <section class="max-w-lg" data-agent-confirm>
    <h2 class="mb-1 text-lg font-semibold">Connected agents</h2>
    <p class="mb-4 text-sm text-muted">Agents you approved to act for you. Revoking takes effect at once.</p>
    <p v-if="failed" class="text-sm text-error">Could not load your agents.</p>
    <p v-else-if="!grants.length" class="text-sm text-muted">No agent is connected.</p>
    <ul v-else class="divide-y divide-default rounded-md border border-default">
      <li v-for="grant in grants" :key="grant.id" class="flex items-start justify-between gap-4 p-3">
        <div class="min-w-0">
          <p class="font-medium">
            {{ grant.agent.name }}
            <UBadge v-if="grant.current" size="sm" variant="subtle" class="ml-1">This session</UBadge>
          </p>
          <p class="truncate text-sm text-muted">{{ grant.scopes.join(", ") }}</p>
          <p class="text-xs text-muted">Until {{ expires(grant.expiresAt) }}</p>
        </div>
        <UButton size="sm" color="neutral" variant="outline" @click="revoke(grant.id)">Revoke</UButton>
      </li>
    </ul>
  </section>
</template>
