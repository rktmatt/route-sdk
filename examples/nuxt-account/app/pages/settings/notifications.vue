<script setup lang="ts">
const home = useAppConfig().demoHome
</script>

<template>
  <UiContainer class="py-10">
    <NuxtLink :to="home" class="text-sm text-muted hover:text-default">← Home</NuxtLink>
    <AgentSurface id="notifications-form" capability="account.update-notifications" class="mt-6 max-w-lg">
      <h1 class="mb-6 text-2xl font-semibold">Email notifications</h1>
      <NotificationsForm />
    </AgentSurface>
  </UiContainer>
</template>
