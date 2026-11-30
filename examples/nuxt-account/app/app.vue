<script setup lang="ts">
import { useRouteAgent } from "@route-sdk/vue"
import { onMounted } from "vue"

const dev = import.meta.dev
const agent = useRouteAgent()
const { start } = useAgentActivity()
onMounted(() => start(agent, { dev }))
</script>

<template>
  <div>
    <ClientOnly v-if="dev">
      <DevAgentDevBanner />
    </ClientOnly>
    <NuxtPage />
    <ClientOnly>
      <SurfaceModals />
      <UiToaster />
    </ClientOnly>
    <ClientOnly v-if="dev">
      <DevAgentActivityCard />
    </ClientOnly>
  </div>
</template>
