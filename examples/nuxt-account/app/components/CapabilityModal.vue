<script setup lang="ts">
import type { Component } from "vue"

// A capability's form in a modal: the same surface as its page, opened without leaving the current one.
defineProps<{ title: string; surface: string; capability: string; form: Component }>()
const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <UModal :title="title" :close="{ onClick: () => emit('close') }">
    <template #body>
      <AgentSurface :id="surface" :capability="capability" class="p-0">
        <component :is="form" />
      </AgentSurface>
    </template>
  </UModal>
</template>
