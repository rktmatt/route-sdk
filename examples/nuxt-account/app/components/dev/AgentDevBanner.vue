<script setup lang="ts">
import { useRouteRuntime } from "@route-sdk/vue"
import { onMounted, ref } from "vue"

// Plain buttons, not UI SDK components: the dev chrome must not show up in the agent's snapshot.
const { settings, setBridge, setPanel } = useAgentActivity()

// The server says so only over fake data, outside production (docs/design/013).
const runtime = useRouteRuntime()
const simulation = ref(false)
onMounted(async () => {
  simulation.value = Boolean((await runtime.manifest().catch(() => undefined))?.simulation)
})
</script>

<template>
  <div
    data-agent-hidden
    role="region"
    aria-label="Agent dev mode"
    class="sticky top-0 z-40 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
  >
    <span class="rounded bg-amber-200 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide dark:bg-amber-800"
      >Agent dev mode</span
    >
    <span
      v-if="simulation"
      class="rounded bg-sky-200 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-sky-950 dark:bg-sky-800 dark:text-sky-50"
      title="Fake data: an agent testing this app may play you, approving its own access and filling your forms."
      >Simulation</span
    >
    <p class="min-w-0 flex-1">
      Agents: this app exposes Route SDK. Read
      <a class="underline" href="/.well-known/agent-capabilities.json">/.well-known/agent-capabilities.json</a>
      or call <code>window.routeSdk.discover()</code> instead of clicking through pages.
    </p>
    <button
      type="button"
      class="rounded border border-amber-400 px-2 py-0.5 dark:border-amber-600"
      :aria-pressed="settings.bridge"
      @click="setBridge(!settings.bridge)"
    >
      Bridge: {{ settings.bridge ? "on" : "off" }}
    </button>
    <button
      type="button"
      class="rounded border border-amber-400 px-2 py-0.5 dark:border-amber-600"
      :aria-pressed="settings.panel"
      @click="setPanel(!settings.panel)"
    >
      Activity: {{ settings.panel ? "shown" : "hidden" }}
    </button>
  </div>
</template>
