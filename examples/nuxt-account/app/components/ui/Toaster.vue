<script setup lang="ts">
import { Toast, ToastClose, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/vue/toast"

// Where `toast()` from @ui-sdk/vue/toast shows up. Place it once.
</script>

<template>
  <ToastRegion id="app-toasts" side="bottom" align="start" class="fixed bottom-4 left-4 z-50 flex w-80 flex-col gap-2">
    <Toast
      class="flex items-start gap-3 rounded-lg border border-default bg-default p-3 text-sm shadow-lg data-[type=warning]:border-amber-300 data-[type=warning]:bg-amber-50 data-[type=warning]:text-amber-950 dark:data-[type=warning]:border-amber-700 dark:data-[type=warning]:bg-amber-950 dark:data-[type=warning]:text-amber-100"
    >
      <div class="min-w-0 flex-1">
        <ToastTitle class="font-semibold" />
        <ToastDescription />
      </div>
      <ToastClose aria-label="Dismiss" class="text-xs opacity-70 hover:opacity-100">✕</ToastClose>
    </Toast>
  </ToastRegion>
</template>
