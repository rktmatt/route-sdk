<script setup lang="ts">
import type { Component } from "vue"

// A capability's form in a dialog: the same surface as its page, opened without leaving the current one. The
// dialog's content mounts only while open, so `open()` waits for the surface's root to appear.
defineProps<{ title: string; surface: string; capability: string; form: Component }>()
const open = defineModel<boolean>("open", { required: true })
</script>

<template>
  <UiDialog v-model:open="open" :title="title">
    <AgentSurface :id="surface" :capability="capability" class="p-0">
      <component :is="form" />
    </AgentSurface>
  </UiDialog>
</template>
