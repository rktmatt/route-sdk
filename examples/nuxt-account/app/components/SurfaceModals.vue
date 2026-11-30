<script setup lang="ts">
import { useSurface } from "@route-sdk/vue"
import { markRaw, reactive } from "vue"
import CapabilityModal from "./CapabilityModal.vue"
import NotificationsForm from "./NotificationsForm.vue"
import PasswordChangeForm from "./PasswordChangeForm.vue"

// Lets the agent open these forms from any page without navigating. Pages that show the form inline win:
// `open()` uses a surface already on the page. Without this component, `open()` falls back to the page's href.
const modals = reactive([
  {
    surface: "password-form",
    capability: "account.change-password",
    title: "Change password",
    form: markRaw(PasswordChangeForm),
    open: false,
  },
  {
    surface: "notifications-form",
    capability: "account.update-notifications",
    title: "Email notifications",
    form: markRaw(NotificationsForm),
    open: false,
  },
])

for (const modal of modals) {
  // Route SDK waits for the surface's root to mount: opening is all the opener does.
  useSurface(modal.surface, { modal: () => void (modal.open = true) })
}
</script>

<template>
  <CapabilityModal
    v-for="modal in modals"
    :key="modal.surface"
    v-model:open="modal.open"
    :title="modal.title"
    :surface="modal.surface"
    :capability="modal.capability"
    :form="modal.form"
  />
</template>
