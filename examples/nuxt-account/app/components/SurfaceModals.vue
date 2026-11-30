<script setup lang="ts">
import { useSurface } from "@route-sdk/vue"
import { markRaw } from "vue"
import CapabilityModal from "./CapabilityModal.vue"
import NotificationsForm from "./NotificationsForm.vue"
import PasswordChangeForm from "./PasswordChangeForm.vue"

// Lets the agent open these forms from any page without navigating. Pages that show the form inline win:
// `open()` uses a surface already on the page. Without this component, `open()` falls back to the page's href.
const overlay = useOverlay()
const modals = [
  {
    surface: "password-form",
    capability: "account.change-password",
    title: "Change password",
    form: markRaw(PasswordChangeForm),
  },
  {
    surface: "notifications-form",
    capability: "account.update-notifications",
    title: "Email notifications",
    form: markRaw(NotificationsForm),
  },
]

for (const props of modals) {
  const modal = overlay.create(CapabilityModal, { props })
  // `open()` returns a promise that settles on close. Route SDK waits for the surface to mount instead.
  useSurface(props.surface, { modal: () => modal.open() })
}
</script>

<template>
  <span hidden />
</template>
