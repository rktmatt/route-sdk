<script setup lang="ts">
import { Button } from "@ui-sdk/vue/button"

// UI SDK's Button with this app's look. Listeners and attributes, such as `@click` and `data-agent-confirm`, pass
// through to it, so the agent sees and presses it like any UI SDK button.
const { variant = "solid", size = "md" } = defineProps<{
  variant?: "solid" | "outline" | "ghost"
  size?: "sm" | "md"
}>()

const variants = {
  solid: "bg-primary text-inverted hover:opacity-90",
  outline: "border border-default hover:bg-elevated",
  ghost: "hover:bg-elevated",
}
const sizes = { sm: "px-2.5 py-1 text-xs", md: "px-4 py-2 text-sm" }
</script>

<template>
  <Button
    :class="[variants[variant], sizes[size]]"
    class="inline-flex items-center justify-center gap-2 rounded-md font-medium transition focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none data-disabled:opacity-50 data-pending:opacity-60"
  >
    <slot />
  </Button>
</template>
