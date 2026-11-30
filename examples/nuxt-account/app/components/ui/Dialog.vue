<script setup lang="ts">
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from "@ui-sdk/vue/dialog"

// UI SDK's Dialog with this app's look: focus, Escape, outside presses and the inert page come from UI SDK.
// Whether an outside press closes it is the app's call; Route SDK reports a handoff surface that closes.
defineProps<{ title: string }>()
const open = defineModel<boolean>("open", { required: true })
</script>

<template>
  <Dialog v-model:open="open" :persistent-elements="['#app-toasts']">
    <DialogBackdrop
      class="fixed inset-0 bg-black/40 transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0"
    />
    <DialogContent
      class="fixed inset-0 m-auto h-fit max-h-[85vh] w-[calc(100vw-2rem)] max-w-lg overflow-auto rounded-xl border border-default bg-default p-6 text-default shadow-xl transition data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0"
    >
      <div class="mb-4 flex items-start justify-between gap-4">
        <DialogTitle class="text-lg font-semibold">{{ title }}</DialogTitle>
        <DialogClose aria-label="Close" class="rounded-md px-2 text-muted hover:bg-elevated hover:text-default">
          <span aria-hidden="true">✕</span>
        </DialogClose>
      </div>
      <slot />
    </DialogContent>
  </Dialog>
</template>
