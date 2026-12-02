<script setup lang="ts">
import { onMounted } from "vue"

const agent = useRouteAgent()
const { start } = useAgentActivity()
onMounted(() => start(agent, { dev: false }))

useSeoMeta({
  title: "Live demo",
  description:
    "A fake account app wired with Route SDK. Point an agent at it and watch it discover capabilities, call them, and hand off to you.",
})

const links = [
  { label: "Home", to: "/demo", icon: "i-lucide-house" },
  { label: "Profile", to: "/settings/profile", icon: "i-lucide-user" },
  { label: "Notifications", to: "/settings/notifications", icon: "i-lucide-bell" },
  { label: "Security", to: "/settings/security", icon: "i-lucide-lock" },
]
</script>

<template>
  <div class="min-h-[calc(100vh-var(--ui-header-height))] bg-muted/40 pb-[47vh] lg:pr-[27rem] lg:pb-10">
    <div data-agent-hidden class="border-b border-default bg-default">
      <UContainer class="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
        <div class="flex items-center gap-2">
          <UBadge color="warning" variant="subtle" label="Live demo" />
          <span class="font-semibold">Acme account</span>
        </div>
        <nav aria-label="Demo app" class="flex flex-wrap gap-1">
          <UButton
            v-for="link in links"
            :key="link.to"
            :to="link.to"
            :icon="link.icon"
            :label="link.label"
            color="neutral"
            variant="ghost"
            size="sm"
          />
        </nav>
        <p class="text-xs text-muted lg:ml-auto">
          A fake account, private to your browser. Agents: call <code>window.routeSdk.discover()</code>. It is a
          simulation, so an agent testing it may play you.
        </p>
      </UContainer>
    </div>
    <slot />
    <ClientOnly>
      <DemoAgentPanel />
      <!-- The example's toasts: Docus's own toaster belongs to Nuxt UI. -->
      <UiToaster />
    </ClientOnly>
  </div>
</template>
