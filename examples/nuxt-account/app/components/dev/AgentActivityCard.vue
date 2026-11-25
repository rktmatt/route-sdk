<script setup lang="ts">
import { computed, ref } from "vue"

const { entries, settings, clear } = useAgentActivity()
const collapsed = ref(false)

const calls = computed(() => entries.value.filter((e) => e.kind === "call").length)
const tone: Record<string, string> = {
  call: "text-sky-600 dark:text-sky-400",
  ui: "text-violet-600 dark:text-violet-400",
  handoff: "text-amber-600 dark:text-amber-400",
  done: "text-emerald-600 dark:text-emerald-400",
  failed: "text-red-600 dark:text-red-400",
}
const label: Record<string, string> = { call: "agent", ui: "ui", handoff: "handoff", done: "done", failed: "failed" }
const time = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
</script>

<template>
  <aside
    v-if="settings.panel"
    data-agent-hidden
    aria-label="Agent activity"
    class="fixed right-4 bottom-4 z-30 w-[26rem] max-w-[calc(100vw-2rem)] rounded-lg border border-default bg-elevated text-sm shadow-lg"
  >
    <header class="flex items-center gap-2 border-b border-default px-3 py-2">
      <h2 class="font-semibold">Agent activity</h2>
      <span class="text-xs text-muted">{{ calls }} calls</span>
      <button type="button" class="ml-auto text-xs text-muted hover:text-default" @click="clear">Clear</button>
      <button
        type="button"
        class="text-xs text-muted hover:text-default"
        :aria-expanded="!collapsed"
        @click="collapsed = !collapsed"
      >
        {{ collapsed ? "Show" : "Hide" }}
      </button>
    </header>
    <ol v-if="!collapsed" class="max-h-72 space-y-1 overflow-auto px-3 py-2 font-mono text-xs">
      <li v-if="!entries.length" class="text-muted">
        Waiting for an agent. Calls through window.routeSdk show up here.
      </li>
      <li v-for="entry in entries" :key="entry.id" class="flex gap-2">
        <span class="shrink-0 text-muted">{{ time(entry.at) }}</span>
        <span class="w-14 shrink-0 font-semibold" :class="tone[entry.kind]">{{ label[entry.kind] }}</span>
        <span class="min-w-0 break-words">
          {{ entry.text }}<span v-if="entry.detail" class="text-muted"> · {{ entry.detail }}</span>
        </span>
      </li>
    </ol>
  </aside>
</template>
