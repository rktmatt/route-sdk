<script setup lang="ts">
import { toast } from "@ui-sdk/vue/toast"
import { computed, ref, watch } from "vue"

// A capability's surface: the element `open()` waits for, and where a handoff gets the user's attention.
const props = defineProps<{ id: string; capability: string }>()
const { handoffs, dismissHandoff } = useAgentActivity()
const root = ref<HTMLElement>()

const handoff = computed(() => handoffs.get(props.capability))
const message = computed(() =>
  handoff.value?.reason === "confirm"
    ? "The agent prepared this for you. Check the values, then save."
    : "Only you can do this. The agent opened it and handed it to you.",
)

watch(
  handoff,
  (active, previous) => {
    if (!active || previous) return
    root.value?.scrollIntoView({ behavior: "smooth", block: "center" })
    toast.warning("Your turn", { description: message.value })
  },
  // Immediate: a surface that mounts already handed off, such as a dialog the handoff opened, gets the toast too.
  { flush: "post", immediate: true },
)
</script>

<template>
  <section
    ref="root"
    :data-surface="id"
    :data-handoff="handoff ? handoff.reason : undefined"
    class="relative rounded-xl p-6 transition-shadow"
    :class="handoff ? 'handoff-ring' : ''"
  >
    <div
      v-if="handoff"
      role="status"
      class="mb-5 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
    >
      <span aria-hidden="true" class="text-lg leading-none">✋</span>
      <div class="flex-1">
        <p class="font-semibold">Your turn</p>
        <p>{{ message }}</p>
      </div>
      <button type="button" class="text-xs underline" @click="dismissHandoff(capability)">Dismiss</button>
    </div>
    <slot />
  </section>
</template>
